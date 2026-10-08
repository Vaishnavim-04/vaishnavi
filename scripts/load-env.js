const fs = require('fs'), path = require('path');
module.exports = function loadEnv() {
  const env = {};
  try {
    fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split(/\r?\n/).forEach(l => {
      const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m) env[m[1]] = m[2].replace(/\s+#.*$/, '').replace(/^["']|["']$/g, '');
    });
  } catch (e) {}
  return Object.assign(env, process.env);
};
