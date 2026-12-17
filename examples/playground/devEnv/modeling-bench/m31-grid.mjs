// M23's 10,000 rendered triangles, with control edges only on quad boundaries.
export function gridTopology() {
  const grid = {
    version: 1,
    generation: 0,
    nextId: 1,
    vertices: [],
    edges: [],
    faces: [],
  }
  for (let y = 0; y <= 50; y++)
    for (let x = 0; x <= 100; x++)
      grid.vertices.push({id: grid.nextId++, position: [x / 50, y / 50, 0]})
  for (let y = 0; y <= 50; y++)
    for (let x = 0; x <= 100; x++) {
      const a = 1 + y * 101 + x
      if (x < 100) grid.edges.push({id: grid.nextId++, vertices: [a, a + 1]})
      if (y < 50) grid.edges.push({id: grid.nextId++, vertices: [a, a + 101]})
      if (x < 100 && y < 50)
        grid.faces.push({
          id: grid.nextId++,
          vertices: [a, a + 1, a + 102, a + 101],
        })
    }
  return grid
}
