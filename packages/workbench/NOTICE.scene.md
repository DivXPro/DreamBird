# Third-party notices for DreamBird Workbench scene editing

The scene editor sources, catalog and pose pipeline originate from the
@dreamerbird/camera-studio workspace in DivXPro/theatre v1.9.14. The R3F
dictionaries originate from @dreamerbird/r3f of the same revision. Both
workspaces declared Apache-2.0. See LICENSE.scene-apache for that license.

The 2.0 development branch moved these files into Studio, updated module
paths, build outputs, runtime registration dependencies and public exports.
The DreamBird Workbench package is licensed under Apache-2.0. See LICENSE.

The fullbody-pose-maker notice remains in LICENSE.fullbody-pose-maker.
Model, animation and pose data retain their original attribution and terms.
Verify redistribution rights for each asset before publishing this package.

The optional modeling WASM includes unmodified golf_boolmesh 0.3.0
(Copyright 2025 Saki Komikado, MPL-2.0, see LICENSE.modeling-mpl).
The covered source is available at
https://static.crates.io/crates/golf_boolmesh/golf_boolmesh-0.3.0.crate .
Its dependency glam 0.32.1 is used under MIT, see LICENSE.modeling-glam.
Redistribute the notices and covered-source access with the WASM.

The modeling kernel uses glam 0.32.1 directly as well. Its JSON support
includes serde_json 1.0.157, serde_core 1.0.230, itoa 1.0.19, memchr 2.8.4
and zmij 1.0.23 under MIT.

Cargo.lock additionally records serde 1.0.230, serde_derive 1.0.230,
proc-macro2 1.0.107, quote 1.0.47, syn 3.0.10 and unicode-ident 1.0.27.
These are outside the current wasm32 dependency tree. See
LICENSE.modeling-json for the MIT texts and Unicode License v3.
