# Third-party notices

This project includes or builds in the following, each under its own licence:

| What | Where | Licence |
| --- | --- | --- |
| [esbuild](https://github.com/evanw/esbuild) 0.28.2, linux-arm binary from the npm package `@esbuild/linux-arm` | `vendor/esbuild-linux-arm` (installed on the TV as `server/esbuild`) | MIT, Copyright (c) 2020 Evan Wallace |
| [core-js](https://github.com/zloirock/core-js) 3.51.0 polyfills, built with `core-js-builder` | `src/vendor/core-js.min.js` | MIT, Copyright (c) 2013–2025 Denis Pushkarev (zloirock.ru), Copyright (c) 2025–2026 CoreJS Company (core-js.io) |
| Root certificates from [Mozilla's CA Certificate Program](https://wiki.mozilla.org/CA) | `app/certs/extra-roots.pem` | MPL 2.0 |

The full MIT licence text for esbuild and core-js:

```
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

Spectrum is a trademark of Charter Communications. This project is not affiliated with or
endorsed by Charter.
