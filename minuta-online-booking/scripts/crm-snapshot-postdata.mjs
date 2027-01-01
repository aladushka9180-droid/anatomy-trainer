import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {splitRestoreSql} from './crm-snapshot-target-sql.mjs';

// Webhook arguments can contain URLs, headers and API keys. Never load them
// into the isolated database or export them to the authorized test project.
export function filterPostData(input) {
  return filteredParts(splitRestoreSql(input));
}
function filteredParts(parts, verified) {
  let removed=0;
  const output=parts.filter(part=>{
    if(verified?.has(part))return true;
    if(part.kind!=='sql'||!/^CREATE TRIGGER\b/i.test(part.mask))return true;
    if(/\bEXECUTE FUNCTION supabase_functions\.http_request\(/i.test(part.mask)){
      removed++;return false;
    }
    assert(/\bEXECUTE FUNCTION public\.[a-z_][a-z0-9_]*\(\s*\);$/i.test(part.mask),
      'Unreviewed trigger function or arguments');
    return true;
  }).map(part=>part.text).join('');
  return {output,removed};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  let phase='INPUT',input;
  try{
    const offers=process.env.MINUTA_RESTORE_CANDIDATE_VERSION==='offline-client'&&process.argv.length===6;
    assert(offers||process.argv.length===4);
    phase='READ';
    input=readFileSync(process.argv[2],'utf8');
    phase='SPLIT';
    let filtered;
    if(offers){
      const {verifyOfferDefinitions,verifyOfferTriggers}=await import('./offline-client-offers.mjs');
      phase='DEPENDENCY_DEFINITION';
      const trusted=verifyOfferDefinitions(readFileSync(process.argv[4],'utf8'));
      phase='DEPENDENCY_TRIGGER';
      const parts=splitRestoreSql(input);
      const exact=verifyOfferTriggers(parts);
      phase='SPLIT';
      filtered=filteredParts(parts,exact);
      phase='DEPENDENCY_WRITE';
      writeFileSync(process.argv[5],trusted,{mode:0o600,flag:'wx'});
    }else{
      filtered=filterPostData(input);
    }
    const {output,removed}=filtered;
    phase='WRITE';
    writeFileSync(process.argv[3],output,{mode:0o600});
    console.log(`Outbound webhook definitions excluded: ${removed}`);
  }catch(error){
    if(process.env.MINUTA_RESTORE_CANDIDATE_VERSION==='offline-client'){
      // Report fixed categories only. Never log the thrown object or any source text.
      const codes=new Map([
        ['Unreviewed trigger function or arguments','TRIGGER'],
        ['Unsupported restore meta-command','SPLIT_META'],
        ['Embedded restore meta-command is prohibited','SPLIT_EMBEDDED_META'],
        ['Unterminated restore statement','SPLIT_STATEMENT'],
        ['Unterminated restore comment','SPLIT_COMMENT'],
        ['Unterminated restore identifier','SPLIT_IDENTIFIER'],
        ['Unterminated restore string','SPLIT_STRING'],
        ['Unterminated restore function body','SPLIT_BODY'],
        ['Unsupported restore COPY','SPLIT_COPY'],
        ['Invalid COPY boundary','SPLIT_COPY'],
        ['Unterminated restore COPY data','SPLIT_COPY']
      ]);
      if(phase==='SPLIT')phase=codes.get(error?.message)||phase;
      if(phase==='TRIGGER'){
        // Refusal is final. Describe only the shape of the first rejected call.
        try{
          for(const part of splitRestoreSql(input)){
            if(part.kind!=='sql'||!/^CREATE TRIGGER\b/i.test(part.mask))continue;
            if(/\bEXECUTE FUNCTION supabase_functions\.http_request\(/i.test(part.mask))continue;
            if(/\bEXECUTE FUNCTION public\.[a-z_][a-z0-9_]*\(\s*\);$/i.test(part.mask))continue;
            const suffix=part.mask.slice(part.mask.toUpperCase().lastIndexOf('EXECUTE '));
            if(/^EXECUTE PROCEDURE\b/i.test(suffix))phase='TRIGGER_PROCEDURE';
            else if(/^EXECUTE FUNCTION public\.[a-z_][a-z0-9_]*\(/i.test(suffix))phase='TRIGGER_ARGUMENTS';
            else if(/^EXECUTE FUNCTION public\./i.test(suffix))phase='TRIGGER_IDENTIFIER';
            else if(/^EXECUTE FUNCTION /i.test(suffix))phase='TRIGGER_SCOPE';
            break;
          }
        }catch{phase='TRIGGER'}
      }
      if(phase==='READ'&&error?.code==='ENOENT')phase='READ_MISSING';
      if(phase==='READ'&&error?.code==='EACCES')phase='READ_PERMISSIONS';
      console.error('Offline-client post-data stage: '+phase);
    }
    console.error('Offline post-data filter refused input; private SQL withheld');
    process.exitCode=1;
  }
}
