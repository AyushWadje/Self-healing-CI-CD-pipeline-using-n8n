// n8n Code node: "Guardrail Check"  (mode: Run Once for All Items)
// Place it after "Extract Ai Responce" and before "Create Branch".
// Input: the Extract node output, which includes file_path.
// Output: the same data plus allowed (boolean) and reason (string).
// Keep the patterns in sync with the shell check in .github/workflows/main.yml.

const PROTECTED = [
  /^\.github\/workflows\//,          // CI workflow files
  /(^|\/)test\.js$/,                 // the smoke test
  /\.(test|spec)\.[^/]+$/,           // *.test.* and *.spec.*
  /(^|\/)(test|tests|__tests__)\//,  // test folders
];

const item = $input.first().json;
const path = String(item.file_path || '');
const blocked = !path || PROTECTED.some((re) => re.test(path));

return [{
  json: {
    ...item,
    allowed: !blocked,
    reason: blocked ? `Fix targets a protected path: ${path || '(empty path)'}` : '',
  },
}];
