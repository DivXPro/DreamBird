# DreamBird Playground

Run these commands from the repository root to start the Workbench scene editor.

```sh
pnpm install
pnpm playground
```

Open [http://localhost:8082](http://localhost:8082). The app lives in
`examples/playground` and opens one built-in starter scene. The current scene
autosaves in IndexedDB. The same browser restores it on the next visit. Browser
storage is local to that browser and can be cleared with its site data. Assets
are stored locally as well.

The starter scene, **Courier 01**, is a biplane made from editable solids.
Select `Body` in the scene tree to adjust its width, or edit the wing dimensions
and materials. Play the six-second timeline to spin `Propeller` and move
`Key Light`. Select `Shot Camera` to preview the move along `Dolly Arc`, then
move `Focus` to change its aim. Returning users can download a backup and choose
**Restore starter scene** to load the biplane.

The folder button on the top toolbar opens **Project**. Its dot shows whether
the browser is saving, has saved, or encountered an error. Expand **Performance
& geometry** for the kernel, frame rate and selected solid's topology.

- **Download project** (Ctrl/Cmd+S) saves the committed scene as
  `.dreambird.json`, including native modeling documents and animation tracks.
  The importer also accepts previous `.theatre.json` projects.
  Imported assets stay in this browser. Keep their source files separately.
- **Open local scene** (Ctrl/Cmd+O), **New blank project** and **Restore starter
  scene** replace the current browser project after confirmation. Download a
  copy first if you want to keep the current scene. A blank project stays blank
  after reload.
- If another tab saves first, download a copy of your edits before reloading the
  latest saved scene.

Use the asset library to add objects and characters, edit poses and gestures,
set up cameras and paths, and animate properties on the timeline. The editor can
export images and video. In the viewport, `W` selects, `G` moves, `R` rotates
and `S` scales objects. Pose mode supports `G` and `R`. Use Ctrl/Cmd+Z to undo
and Ctrl/Cmd+Shift+Z (or Ctrl+Y) to redo. Text inputs keep their normal editing
shortcuts.

## Remote state and automation

The default Playground is local. To try the demo's optional remote state
adapter, use the following command.

```sh
VITE_STUDIO_STATE_URL=/api/scene pnpm playground
```

The demo server stores its snapshot in `~/.camera-host-demo/scene.json` by
default. `STUDIO_DEMO_STATE_FILE` selects another file. A host can instead set
`VITE_STUDIO_STATE_URL` to its own compatible endpoint. See the
[embedding guide](workbench-embedding.md#http-快照与增量协议) for the protocol and
conflict handling. This remote mode is a separate configuration from the local
browser scene. Local replacement actions are hidden in remote mode.

For future automation and integrations, the
[JavaScript API guide](studio-agent-js-api.md) and
[HTTP agent guide](studio-agent-http.md) describe the available interfaces. The
web Playground runs in a browser. The same demo also has an Electron host with
native menus and desktop integration. See the
[desktop instructions](workbench-embedding.md) for its build and launch commands.
