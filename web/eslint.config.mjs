import globals from 'globals';
export default [{
  files:['src/**/*.js','sw.js','cloud/**/*.js'],
  languageOptions:{ecmaVersion:'latest',sourceType:'module',globals:{...globals.browser,...globals.serviceworker}},
  rules:{'no-undef':'error','no-unreachable':'error','no-dupe-keys':'error','no-duplicate-case':'error','no-fallthrough':'error','valid-typeof':'error'}
}];
