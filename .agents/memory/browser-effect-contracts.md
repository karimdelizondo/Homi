---
name: Browser effect return contracts
description: Why browser calls inside React effects need explicit no-return blocks
---

Use explicit block bodies for React effects that call browser APIs; do not implicitly return a browser API's result.

**Why:** Homi's browser returned a Promise from `scrollTo` while the installed TypeScript DOM declarations allowed the code as void. Typechecking alone did not catch React treating the Promise as a cleanup function.

**How to apply:** Preserve the source-level effect regression check when changing navigation effects. Test cleanup/unmount behavior against both void-returning and Promise-returning browser implementations.
