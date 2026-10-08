// Writes public/env.js from .env (only the PUBLIC keys below reach the browser).
const fs = require('fs'), path = require('path'), env = require('./load-env')();
const PUBLIC = ['DEFAULT_LANG', 'EMERGENCY_NUMBER', 'MAPS_SEARCH_URL'];
const out = {}; PUBLIC.forEach(k => { if (env[k]) out[k] = env[k]; });
fs.writeFileSync(path.join(__dirname, '..', 'public', 'env.js'), 'window.__ENV__ = ' + JSON.stringify(out, null, 2) + ';\n');
console.log('env.js written:', out);
