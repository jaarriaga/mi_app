// Flutter 3.47.3 on Windows normalizes URI paths to backslashes before checking
// a literal "canvaskit/" prefix. Its Chrome test server consequently returns 404
// for the SDK's own JS/WASM assets. Apply the one-line path fix to a workspace
// copy of flutter_tools only; never modify the installed SDK or disable security.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
const workspace=fileURLToPath(new URL('../',import.meta.url));
const sdk=resolve(process.argv[2]||process.env.FLUTTER_ROOT||'C:/src/flutter_windows_3.47.3-stable/flutter');
const original=join(sdk,'packages/flutter_tools');
const target=join(workspace,'.dart_tool/web-test-tools');
mkdirSync(target,{recursive:true});
for(const dir of ['bin','lib'])cpSync(join(original,dir),join(target,dir),{recursive:true});
const source=join(target,'lib/src/test/flutter_web_platform.dart');
const text=readFileSync(source,'utf8');
const before='final String fullPath = _fileSystem.path.fromUri(request.url);';
if(!text.includes(before))throw Error('SDK_DIFFERENT: inspect SDK path handling before applying this workaround.');
writeFileSync(source,text.replace(before,'final String fullPath = request.url.path;'));
const configPath=join(original,'.dart_tool/package_config.json');
const config=JSON.parse(readFileSync(configPath,'utf8'));
for(const pkg of config.packages)pkg.rootUri=pkg.name==='flutter_tools'?pathToFileURL(target+'/').href:new URL(pkg.rootUri,pathToFileURL(configPath)).href;
const configOut=join(target,'package_config.json');writeFileSync(configOut,JSON.stringify(config));
const exe=join(sdk,'bin/cache/dart-sdk/bin/dart.exe');
const args=[`--packages=${configOut}`,join(target,'bin/flutter_tools.dart'),'test','test/web_app_test.dart','--platform','chrome','--no-pub','--reporter','expanded','--timeout','90s'];
console.log('Chrome tests: local SDK asset-path correction; installed SDK unchanged.');
const child=spawn(exe,args,{cwd:workspace,env:{...process.env,FLUTTER_ROOT:sdk,CI:'true',FLUTTER_SUPPRESS_ANALYTICS:'true',DART_SUPPRESS_ANALYTICS:'true'},windowsHide:true,stdio:'inherit'});
child.on('error',()=>{console.error('WEB_TEST_LAUNCH_FAILED');process.exitCode=1;});
child.on('exit',code=>process.exitCode=code??1);
process.on('SIGINT',()=>child.kill('SIGINT'));
