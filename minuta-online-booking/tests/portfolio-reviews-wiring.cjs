// Apply only in the synthetic browser response. No worktree edits or fallback access to production.
const assert=require('node:assert/strict');
const init=`const portfolioReviewsController = window.MinutaPortfolioReviews?.connect({
  db, escapeHtml, notify, canWrite:requireWrites, confirm:requestProviderConfirmation, download:reportExportDownload,
  scope:()=>{
    const org=organizationController?.getActiveOrganization?.();
    return {actor:currentUser?.id,org:org?.id,role:org?.current_role,generation:sessionGeneration,demo:bookingUsesDemoData()};
  }
});
`;
const hooks=[
  ['function renderProviderReviews() {', '  if (globalThis.MinutaPortfolioReviews && portfolioReviewsController) return portfolioReviewsController.render();'],
  ['async function loadProviderReviews() {','  if (globalThis.MinutaPortfolioReviews && portfolioReviewsController) return portfolioReviewsController.load();'],
  ['  onActiveOrganizationChange: organization => {',`    if (portfolioReviewsController) {
      portfolioReviewsController.clear();
      if (organization && $('#dashboard')?.dataset.activeView === 'portfolio')
        queueMicrotask(() => { void portfolioReviewsController.load(); });
    }`]
];
function inject(text,marker,sub){
  assert.equal(text.split(marker).length,2,marker);
  return text.replace(marker,()=>sub);
}
exports.apply=(name,text)=>{
  if(name==='provider.html'){
    const marker='<link rel="stylesheet" href="portfolio-soft-ui.css?v=1085">';
    text=inject(text,marker,marker+'\n<link rel="stylesheet" href="portfolio-reviews.css">');
    const script='<script src="provider.js?v=1133" defer></script>';
    return inject(text,script,'<script src="portfolio-reviews.js" defer></script>\n'+script);
  }
  assert.equal(name,'provider.js');
  const marker='const organizationController = window.MinutaOrganization.createController({';
  text=inject(text,marker,init+'\n'+marker);
  for(const [anchor,extra] of hooks)text=inject(text,anchor,anchor+'\n'+extra);
  return text;
};
exports.init=init;
exports.hooks=hooks;
