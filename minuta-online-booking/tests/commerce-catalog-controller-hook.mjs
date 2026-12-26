// Export the actual reviewed change, never transform the controller under test.
import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
if(process.argv.includes('--emit-patch')){
  const cwd=fileURLToPath(new URL('..',import.meta.url));
  const patch=execFileSync('git',['diff','--no-color','--unified=0','origin/main','--','commerce-management.js'],{cwd,encoding:'utf8'});
  if(!patch.includes('async function syncCatalog(')) throw Error('Missing catalog integration');
  writeFileSync(new URL('../docs/commerce-catalog-controller.patch',import.meta.url),patch.replace(/^ $/gm,''));
}
