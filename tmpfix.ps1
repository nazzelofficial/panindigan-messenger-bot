const fs = require('fs');
const s = fs.readFileSync('src/logging/colorized-destination.ts', 'utf8');
const fixed = s.replace(/out \+=   \$\{C\.darkGray\}A..?\$\{C\.reset\}  \+ context/g, (m, ...a) => m); 
fs.writeFileSync('tmpfix.js', 'ok');
