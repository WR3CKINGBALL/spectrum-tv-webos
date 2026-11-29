// Find the lowest ECMAScript version that parses each file, and show the first
// construct that fails at ES2016 (≈ what Chrome 53 on webOS 4 understands).
const fs = require('fs');
const acorn = require('acorn');
const versions = [2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025];
for (const file of process.argv.slice(2)) {
  const src = fs.readFileSync(file, 'utf8');
  let min = null, firstErr = null;
  for (const v of versions) {
    try { acorn.parse(src, { ecmaVersion: v, sourceType: 'script', allowHashBang: true }); min = v; break; }
    catch (e) {
      if (v === 2016) {
        const p = e.pos || 0;
        firstErr = `${e.message} :: …${src.slice(Math.max(0, p - 60), p + 60).replace(/\s+/g, ' ')}…`;
      }
    }
  }
  console.log(`\n${file.split(/[\\/]/).pop()}  size=${(src.length / 1e6).toFixed(2)}MB  parses-as=ES${min ?? '>2025 or module'}`);
  if (firstErr) console.log('  first ES2016 failure: ' + firstErr);
  const counts = {
    'async fn': (src.match(/\basync\s+(function\b|\(|[A-Za-z_$][\w$]*\s*=>)/g) || []).length,
    'await': (src.match(/\bawait\s+[\w$(]/g) || []).length,
    'obj spread {...x}': (src.match(/[{,]\s*\.\.\.[A-Za-z_$]/g) || []).length,
    'optional chain ?.': (src.match(/[\w$\])]\?\.[A-Za-z_$(\[]/g) || []).length,
    'nullish ??': (src.match(/\?\?[^?]/g) || []).length,
    'catch{ (no binding)': (src.match(/catch\s*\{/g) || []).length,
  };
  console.log('  rough feature counts:', JSON.stringify(counts));
}
