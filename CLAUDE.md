@AGENTS.md

## Reuse LoopZero first

This product is built on LoopZero. Before writing code for a capability, check whether the installed `loopzero-*` packages or the sibling LoopZero repositories already ship it, by reading the types under `node_modules/<package>/dist`. Code that another product would need goes into LoopZero first, then into this product.
