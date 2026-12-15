//! A recipe is an isolated sequence of assignments and named checkpoints.
//! Interpret expressions while parsing. Only the explicit geometry dispatch
//! below can act on a mesh, and no statement can interact with the host.
mod lexer;
mod mesh;
mod parameters;
#[cfg(test)]
mod tests;
mod transform;

use crate::{args::Args, mesh::PolyMesh, modifiers, ops, primitives};
use lexer::Token;
use modeling_core::topology::MAX_TRIANGLES;
use serde_json::Value;
use std::{collections::BTreeMap, rc::Rc};

const MAX_DEPTH: usize = 32;
const MAX_STATEMENTS: usize = 64;
// Charge for intermediate results as well as clones. Even a short input can
// otherwise double a list repeatedly or retain many large meshes in snapshots.
const MAX_WORK: usize = 64 * 1024 * 1024;

#[derive(Clone)]
enum Item {
    Data(Value),
    Part(PolyMesh),
    Editable(Box<mesh::NamedMesh>),
}

impl Item {
    fn number(n: f64) -> Result<Self, String> {
        if !n.is_finite() {
            return Err("Non-finite recipe arithmetic".into());
        }
        Ok(Self::Data(Value::from(n)))
    }

    fn scalar(&self) -> Result<f64, String> {
        match self {
            Self::Data(v) => v.as_f64().ok_or_else(|| "Expected number".into()),
            _ => Err("Expected number".into()),
        }
    }

    fn data(self) -> Result<Value, String> {
        match self {
            Self::Data(v) => Ok(v),
            _ => Err("Unexpected mesh argument".into()),
        }
    }

    fn part(self) -> Result<PolyMesh, String> {
        match self {
            Self::Part(m) => Ok(m),
            Self::Editable(m) => m.into_poly(),
            _ => Err("Expected a mesh".into()),
        }
    }
}

fn data_cost(value: &Value, depth: usize) -> Result<usize, String> {
    if depth > MAX_DEPTH {
        return Err("Recipe value nested too deeply".into());
    }
    let mut bytes = 32;
    match value {
        Value::Array(list) => {
            for v in list {
                bytes += data_cost(v, depth + 1)?;
            }
        }
        Value::String(s) => bytes += s.len(),
        _ => {}
    }
    if bytes > 1024 * 1024 {
        return Err("Recipe value exceeds size limit".into());
    }
    Ok(bytes)
}

fn mesh_cost(m: &PolyMesh, copies: usize) -> Result<usize, String> {
    // Fixed charges keep acceptance independent of native/WASM pointer size.
    let triangles = ops::triangle_count(m)?;
    let mut bytes = m.verts.len() * 24 + m.surfaces.len() * 48;
    for face in &m.faces {
        bytes += 128 + 32 * face.verts.len();
        // A single tagged face can become thousands of faces after refinement.
        let tags = face.tags.iter().map(|s| 24 + s.len()).sum::<usize>();
        if tags > 2048 {
            return Err("Face tags exceed recipe budget".into());
        }
        bytes += tags;
    }
    for mat in &m.materials {
        bytes += 40 + mat.name.len();
    }
    if triangles > MAX_TRIANGLES / copies
        || bytes > MAX_WORK / copies
        || m.verts.iter().any(|v| !v.as_vec3().is_finite())
    {
        return Err("Invalid or oversized recipe mesh".into());
    }
    Ok(bytes * copies)
}

// Checkpoints retain immutable bindings, never a deep copy of the scene.
type Bindings<'s> = BTreeMap<&'s str, Rc<Item>>;

struct Recipe<'s> {
    tokens: Vec<Token<'s>>,
    pos: usize,
    vars: Bindings<'s>,
    snapshots: BTreeMap<String, Bindings<'s>>,
    work_left: usize,
    calls: usize,
    booleans_left: usize,
}

pub(super) fn run(base: PolyMesh, code: &str) -> Result<PolyMesh, String> {
    let mut recipe = Recipe {
        tokens: lexer::tokenize(code)?,
        pos: 0,
        vars: BTreeMap::from([("base", Rc::new(Item::Part(base)))]),
        snapshots: BTreeMap::new(),
        work_left: MAX_WORK,
        calls: 0,
        booleans_left: 128,
    };
    let mut statements = 0;
    while recipe.peek() != &Token::End {
        if recipe.eat(b';') {
            continue;
        }
        statements += 1;
        if statements > MAX_STATEMENTS {
            return Err("Too many recipe statements".into());
        }
        recipe.statement()?;
        if recipe.peek() != &Token::End && !recipe.eat(b';') {
            return Err("Expected end of statement".into());
        }
    }
    let result = recipe
        .vars
        .remove("result")
        .ok_or("Missing recipe result")?;
    drop(recipe);
    Rc::unwrap_or_clone(result).part()
}

impl<'s> Recipe<'s> {
    fn peek(&self) -> &Token<'s> {
        &self.tokens[self.pos]
    }

    fn eat(&mut self, c: u8) -> bool {
        if self.peek() == &Token::Symbol(c) {
            self.pos += 1;
            return true;
        }
        false
    }

    fn require(&mut self, c: u8) -> Result<(), String> {
        self.eat(c)
            .then_some(())
            .ok_or_else(|| format!("Expected '{}'", c as char))
    }

    fn name(&mut self) -> Result<&'s str, String> {
        let Token::Name(name) = *self.peek() else {
            return Err("Expected identifier".into());
        };
        self.pos += 1;
        Ok(name)
    }

    fn charge(&mut self, cost: usize) -> Result<(), String> {
        self.work_left = self
            .work_left
            .checked_sub(cost)
            .ok_or("Recipe exceeds work budget")?;
        Ok(())
    }

    // One call can expand into a sequence of boolean solves. Budget all of
    // them before handing the mesh to an operator, even if every cut misses.
    fn check_solves(&mut self, name: &str, a: &Args, mesh: &PolyMesh) -> Result<(), String> {
        let count = match name {
            "cut" => a.get(1, "at").and_then(Value::as_array).map_or(1, Vec::len),
            "union" | "difference" | "intersect" | "boolean" => 1,
            "mirror" if a.flag(1, "union", true)? => 1,
            "array" | "radial" if a.flag(if name == "array" { 2 } else { 3 }, "union", true)? => {
                a.count(0, "count", 0, 128)?.saturating_sub(1)
            }
            _ => 0,
        };
        self.booleans_left = self
            .booleans_left
            .checked_sub(count)
            .ok_or("Too many boolean operations")?;
        if count > 1 {
            self.charge(mesh_cost(mesh, 1)?.saturating_mul(count - 1))?;
        }
        Ok(())
    }

    fn statement(&mut self) -> Result<(), String> {
        let name = self.name()?;
        if self.eat(b'=') {
            let item = self.expr(0, 0)?;
            if let Item::Data(value) = &item {
                self.charge(data_cost(value, 0)?)?;
            }
            self.vars.insert(name, Rc::new(item));
            return Ok(());
        }
        self.require(b'(')?;
        let Value::String(arg) = self.expr(0, 0)?.data()? else {
            return Err("Expected string argument".into());
        };
        self.require(b')')?;
        match name {
            "checkpoint" => {
                self.snapshots.insert(arg, self.vars.clone());
            }
            "rollback" => {
                self.vars = self
                    .snapshots
                    .get(&arg)
                    .ok_or("Unknown checkpoint")?
                    .clone();
            }
            "units" if arg == "m" => {}
            "units" => return Err("Studio recipes use metres".into()),
            _ => return Err(format!("Unknown recipe statement {name}")),
        }
        Ok(())
    }

    // Precedence climbing. A pipe consumes a call on its right, not an
    // arbitrary expression, and is always lower precedence than arithmetic.
    fn expr(&mut self, depth: usize, min: u8) -> Result<Item, String> {
        if depth > MAX_DEPTH {
            return Err("Recipe expression nested too deeply".into());
        }
        let mut current = self.atom(depth)?;
        while let Token::Symbol(op) = *self.peek() {
            let prec = match op {
                b'|' => 0,
                b'+' | b'-' => 1,
                b'*' | b'/' | b'%' => 2,
                b'^' => 3,
                _ => break,
            };
            if prec < min {
                break;
            }
            self.pos += 1;
            if op == b'|' {
                let name = self.name()?;
                let args = self.arguments(name, depth)?;
                if mesh::signature(name, &args).is_some() {
                    let Item::Editable(editable) = &mut current else {
                        return Err(format!("{name} requires an editable mesh()"));
                    };
                    editable
                        .apply(name, &args, self.work_left)
                        .map_err(|e| format!("{name}: {e}"))?;
                    self.charge(editable.cost())?;
                    continue;
                }
                let mesh = current.part()?;
                self.check_solves(name, &args, &mesh)?;
                let m = match name {
                    "move" | "translate" | "scale" | "rotate" | "on" | "tag" | "mirror"
                    | "array" | "radial" => transform::apply(mesh, name, args, self.work_left)?,
                    "extrude" | "inset" | "bevel" | "cut" | "union" | "difference"
                    | "intersect" | "bisect" | "boolean" => ops::apply(mesh, name, &args)?,
                    _ => modifiers::apply(mesh, name, &args)?,
                };
                self.charge(mesh_cost(&m, 1)?)?;
                current = Item::Part(m);
            } else {
                let a = current.scalar()?;
                let b = self
                    .expr(depth + 1, prec + u8::from(op != b'^'))?
                    .scalar()?;
                current = Item::number(match op {
                    b'+' => a + b,
                    b'-' => a - b,
                    b'*' => a * b,
                    b'/' => a / b,
                    b'%' => a % b,
                    b'^' => a.powf(b),
                    _ => unreachable!(),
                })?;
            }
        }
        Ok(current)
    }

    fn atom(&mut self, depth: usize) -> Result<Item, String> {
        let token = self.peek().clone();
        self.pos += 1;
        match token {
            Token::Number(n) => Item::number(n),
            Token::Text(s) => Ok(Item::Data(Value::String(s))),
            Token::Symbol(sign @ (b'+' | b'-')) => {
                let value = self.expr(depth + 1, 3)?.scalar()?;
                Item::number(if sign == b'-' { -value } else { value })
            }
            Token::Symbol(c @ (b'[' | b'(')) => {
                let end = if c == b'[' { b']' } else { b')' };
                let mut list = Vec::new();
                while !self.eat(end) {
                    let value = self.expr(depth + 1, 0)?;
                    if c == b'(' && list.is_empty() && self.eat(end) {
                        return Ok(value);
                    }
                    list.push(value.data()?);
                    if !self.eat(b',') {
                        self.require(end)?;
                        break;
                    }
                }
                Ok(Item::Data(Value::Array(list)))
            }
            Token::Name(name) if self.peek() == &Token::Symbol(b'(') => {
                let args = self.arguments(name, depth)?;
                if name == "mesh" {
                    return Ok(Item::Editable(Box::default()));
                }
                let m = primitives::create(name, &args)?;
                self.charge(mesh_cost(&m, 1)?)?;
                Ok(Item::Part(m))
            }
            Token::Name(name) => {
                if let Some(item) = self.vars.get(name).cloned() {
                    self.charge(match &*item {
                        Item::Data(v) => data_cost(v, 0)?,
                        Item::Part(m) => mesh_cost(m, 1)?,
                        Item::Editable(m) => m.cost(),
                    })?;
                    return Ok((*item).clone());
                }
                match name {
                    "true" | "false" => Ok(Item::Data(Value::Bool(name == "true"))),
                    "x" | "y" | "z" => Ok(Item::Data(Value::String(name.into()))),
                    "pi" => Item::number(std::f64::consts::PI),
                    _ => Err(format!("Unknown recipe variable {name}")),
                }
            }
            _ => Err("Expected recipe expression".into()),
        }
    }

    fn arguments(&mut self, name: &str, depth: usize) -> Result<Args, String> {
        self.calls += 1;
        if self.calls > 128 {
            return Err("Too many recipe calls".into());
        }
        self.require(b'(')?;
        let mut args = Args::default();
        while !self.eat(b')') {
            let key = match *self.peek() {
                Token::Name(name) if self.tokens[self.pos + 1] == Token::Symbol(b'=') => {
                    self.pos += 2;
                    Some(name)
                }
                _ => None,
            };
            let item = self.expr(depth + 1, 0)?;
            let value = match item {
                Item::Data(v) => v,
                part => {
                    if args.tool.is_some() {
                        return Err("Only one tool mesh is allowed".into());
                    }
                    args.tool = Some(part.part()?);
                    Value::Null
                }
            };
            if let Some(name) = key {
                if args.named.insert(name.into(), value).is_some() {
                    return Err(format!("Repeated argument {name}"));
                }
            } else {
                if !args.named.is_empty() {
                    return Err("Positional argument after named argument".into());
                }
                args.pos.push(value);
            }
            if !self.eat(b',') {
                self.require(b')')?;
                break;
            }
        }
        parameters::check(name, &mut args)?;
        Ok(args)
    }
}
