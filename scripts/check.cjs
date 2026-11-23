const fs = require("node:fs"),
  path = require("node:path"),
  { execFileSync, spawnSync } = require("node:child_process");
for (const folder of ["src", "scripts", "test"])
  for (const file of fs.readdirSync(folder))
    if (/\.(cjs|js)$/.test(file))
      execFileSync(process.execPath, ["--check", path.join(folder, file)], {
        stdio: "inherit",
      });
const { pythonCandidates } = require('../src/platform.cjs');
const source = "from pathlib import Path; [compile(p.read_text(),str(p),'exec') for p in Path('src').glob('*.py')]";
let checked = false;
for (const {command,args} of pythonCandidates()) {
  const result = spawnSync(command,[...args,'-c',source],{encoding:'utf8',windowsHide:true});
  if(result.error)continue;
  if(result.status===0){checked=true;break;}
  if(result.stderr?.includes('SyntaxError'))throw new Error(result.stderr);
}
if(!checked)throw new Error('Python is required for the worker syntax check. Set IVS_PYTHON or add Python to PATH.');
console.log("JavaScript and Python syntax checks passed");
