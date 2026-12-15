# DreamBird browser bundles

A custom build of DreamBird that you can use via a `<script>` tag rather than using a bundler.

## How to use

There are currently two builds:

* `dist/core-and-workbench.js`
* `dist/core-only.min.js`

As the names imply, one includes both `@dreamerbird/workbench` and `@dreamerbird/core`, while the other is a minified version of `@dreamerbird/core`.

Example:

```html
<script src="path/to/core-and-workbench.js"></script>
<script>
  DreamBird.startWorkbench().then(() => {
    const project = DreamBird.getProject("My project")
    const sheet = project.sheet("My sheet")
  })
</script>
```