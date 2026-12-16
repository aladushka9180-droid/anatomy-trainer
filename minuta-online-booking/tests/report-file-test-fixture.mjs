import {createHash,randomUUID} from 'node:crypto';

// Keep the existing timing tests on a deterministic microtask clock.
export const reportTestCrypto={randomUUID,subtle:{digest:async(_,bytes)=>createHash('sha256').update(bytes).digest()}};
export function reportTestReceipt(p,actor) {
  return {data:{id:'1',actor_id:actor,organization_id:p.p_organization,request_id:p.p_request,
    result:p.p_result,owns_request:true,can_deliver:p.p_result==='prepared',filters:{start:p.p_start,end:p.p_end,
      performer:p.p_performer,location:p.p_location,segment:p.p_segment,phone_mode:p.p_phone_mode,format:p.p_format}}};
}
