# Contributing to Theatre.js

## Development workflow

### Setting up the environment

Use Node.js 18 or newer and pnpm 10 (see `packageManager` in the root
`package.json`). Clone the repository and install dependencies:

```sh
pnpm install
```

### Hacking with `playground`

Run `pnpm playground` from the repository root and open
[http://localhost:8082](http://localhost:8082). This starts the Studio demo in
`examples/studio-demo`. See the [Playground guide](docs/guides/playground.md)
for controls and storage options.

### Hacking with `examples/`

Alongside the Studio demo, the [`examples/`](./examples) folder contains a few
small projects that use Theatre.js with [parcel](https://parceljs.org),
[Create react app](create-react-app.dev), and other build tools. This means that
some examples require building packages before running them.

You can do that by running the `build` command at the root of the repo:

```sh
$ pnpm cli build
```

Then build any of the examples:

```
$ cd examples/dom-cra
$ pnpm start
```

### Running unit/integration tests

We use a single [jest](https://jestjs.io/) setup for the repo. The tests files
have the `.test.ts` or `.test.tsx` extension.

You can run the tests at the root of the repo:

```sh
$ pnpm test

# or run them in watch mode:
$ pnpm test --watch
```

### Running end-to-end tests

Install Chromium with `pnpm --filter studio-demo exec playwright install chromium`.
Run `pnpm test:e2e` for the Studio scene. Run `pnpm test:browser` for the
[isolated browser tests](devEnv/browser-tests) covering extensions, storage,
properties, R3F and sync. Playwright starts and stops the fixture server on
port 5200 for those tests.

### Type checking

The packages in this repo have full typescript coverage, so you should be able
to get diagnostics and intellisense if your editor supports typescript.

You can also run a typecheck of the whole repo from the root:

```sh
$ pnpm typecheck

# or in watch mode:
$ pnpm typecheck --watch
```

- If you're using VSCode, we have a ["Typescript watch"](./.vscode/tasks.json)
  task for VSCode that you can use by
  [running](https://code.visualstudio.com/Docs/editor/tasks) "Run Task ->
  Typescript watch".
- If you wish to contribute code without typescript annotations, that's totally
  fine. We're happy to add the annotations to your PR.

### Linting

We're using a minimal [ESLint](https://code.visualstudio.com/Docs/editor/tasks)
setup for linting. If your editor supports ESLint, you should get diagnostics as
you code. You can also run the lint command from the root of the repo:

```sh
$ pnpm lint:all
```

Some lint rules have
[autofix](https://eslint.org/docs/user-guide/command-line-interface#fixing-problems),
so you can run:

```sh
$ pnpm lint:all --fix
```

### Publishing to npm

Currently all packages (except for [`@dreamerbird/r3f`](./packages/r3f/)) share the
same version number. In order to publish to npm, you can run the `release`
script from the root of the repo:

```sh
$ pnpm cli release x.y.z # npm publish version x.y.z
$ pnpm cli release x.y.z-dev.w # npm publish version x.y.z-dev.w and tag it as "dev"
$ pnpm cli release x.y.z-rc.w # npm publish version x.y.z-rc.w and tag it as "rc"
```

## Project structure

The [monorepo](https://en.wikipedia.org/wiki/Monorepo) consists of:

- `@dreamerbird/core` – The core animation library at
  [`./packages/core`](./packages/core).
- `@dreamerbird/studio` – The visual editor at
  [`./packages/studio`](./packages/studio).
- `@dreamerbird/dataverse` – The reactive dataflow library at
  [`./packages/dataverse`](./packages/dataverse).
- `@dreamerbird/react` – Utilities for using Theatre.js with React at
  [`./packages/react`](./packages/react).
- `@dreamerbird/r3f` – The react-three-fiber extension at
  [`./packages/r3f`](./packages/r3f).
- `studio-demo` – The [Playground](#hacking-with-playground), located at
  [`./examples/studio-demo`](./examples/studio-demo).
- `examples/` \* A bunch of [examples](#hacking-with-examples) at
  [./examples](./examples).

In addition, each package may contain a `dotEnv/` folder that holds some
dev-related files, like bundle configuration, lint setup, etc.

## Commands

These commands are available at the root workspace:

```sh
# Run the Studio playground
$ pnpm playground

# Run all the tests.
$ pnpm test

# Run tests in watch mode.
$ pnpm test --watch

# Typecheck all the packages
$ pnpm typecheck

# Typecheck all the packages in watch mode
$ pnpm typecheck --watch

# Run eslint on the repo
$ pnpm lint:all

# Run eslint and auto fix
$ pnpm lint:all --fix

# Build all the packages
$ pnpm cli build

```

> Yarn passes all extra parameters to the internal scripts. So, for example, if
> you wish to run the tests in watch mode, you can run `yarn test --watch`.

## Documentation

The libraries come bundled with typescript definitions with TSDoc comments. You
can explore the API if your editor is configured to display TSDoc comments.

Other references

- [Documentation: https://www.theatrejs.com/docs](https://www.theatrejs.com/docs)
- [API docs: https://www.theatrejs.com/docs/latest/api](https://www.theatrejs.com/docs/latest/api)

## What to contribute

You can contribute with:

- Bug fixes
- Feature suggestions
- Features implementations
- [Documentation](https://github.com/theatre-js/website/) (or write/record
  tutorials of your own which we'll showcase)
- Create examples projects for your own particular dev stack (eg. using
  Pixie/Vue/THREE.js/Babylon/etc)

Another great way to help is to join our
[community](https://discord.gg/bm9f8F9Y9N) and chime in on questions and share
ideas.

### Helping with outstanding issues

Feel free to chime in on any
[issue](https://github.com/theatre-js/theatre/issues). We have labeled some with
["Help wanted"](https://github.com/theatre-js/theatre/issues?q=is%3Aissue+is%3Aopen+sort%3Aupdated-desc+label%3A%22help+wanted%22)
or
["Good first issue"](https://github.com/theatre-js/theatre/issues?q=is%3Aissue+is%3Aopen+sort%3Aupdated-desc+label%3A%22good+first+issue%22)
if you're just getting started with the codebase.

## Sending pull requests

We use Github's regular PR workflow. Basically fork the repo, push your commits,
and send a pull request.

If you're a core contributor and have write access to the repo, you should
submit your pull requests from a branch rather than a personal fork. The naming
convention for these branches should be:

- `(feature|hotfix|docs)/[identifier]` or
- an autogenerated branch name from a Github issue (On an issue without a PR,
  look under the "Development" sidebar heading for a "create a branch link")

Squash & merge should be preferred most of the time to keep the main branch
clean, unless the commit history is relevant, in which case rebase should be
used.

Always update your feature branch with a rebase from the main branch to make
sure that you don't accidentally break main with an undetected conflict.

Branches belonging to merged PRs should be deleted.
