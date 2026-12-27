# Chapter title example

Run `nodereel pack validate examples/sample-node-pack --json` from the repository root. This MIT example contains a single declarative uppercase operation and two input/output fixtures. It requests no permissions.

The [schema](../../schemas/nodereel-pack.schema.json) accepts SemVer versions, a license identifier, up to 16 nodes and a 100–5000 ms limit per node. Permissions describe requested capabilities (network, filesystem or ffmpeg). Validation grants none. Each node declares a unique namespaced type, input and output port maps, an operation and one or more fixtures.

The built-in interpreter supports `identity` (one input and one output of the same type), `uppercase` (one text input and output) and `concat` (two or more text inputs joined in declared order, one text output). Text and subtitle values use strings. Tables use arrays of row objects. JSON and timeline values use objects. Media fixtures describe a file with `mimeType`, `byteSize` and a lowercase `sha256` digest. No fixture path is opened.

Only the manifest is read, up to 256 KiB. Entry points, scripts, unknown properties and symlinks are rejected or ignored outside the manifest. Each node is checked by a separate worker running NodeReel's own interpreter. A passing result covers these fixtures only. It does not install the pack, load its code or confer permission to run any accompanying software.
