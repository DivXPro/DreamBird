# Theatre.js browser bundles

A custom build of Theatre.js that you can use via a `<script>` tag rather than using a bundler.

## How to use

There are currently two builds:

* `dist/core-and-studio.js`
* `dist/core-only.min.js`

As the names imply, one includes both `@dreamerbird/studio` and `@dreamerbird/core`, while the other is a minified version of `@dreamerbird/core`.

Example:

```html
<script src="path/to/core-and-studio.js"></script>
<script>
  Theatre.startStudio().then(() => {
    const project = Theatre.getProject("My project")
    const sheet = project.sheet("My sheet")
  })
</script>
```