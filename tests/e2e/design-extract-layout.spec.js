import {test,expect} from '@playwright/test';
import {loadEnvConfig} from '@next/env';loadEnvConfig(process.cwd());
async function setup(page,count,review=false,status=null){
  const user = { id: "editor-user", email: "admin@test.com", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} };
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const session = { access_token: `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600, role: "authenticated" })}.test`, refresh_token: "test", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user };
  const reference = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split(".")[0];
  await page.addInitScript(({ key, value }) => { document.cookie = `${key}=base64-${value}; path=/; SameSite=Lax`; localStorage.setItem("cookie_consent", "declined"); }, { key: `sb-${reference}-auth-token`, value: encode(session) });
  await page.route("**/auth/v1/**", route => route.fulfill({ json: user }));
  await page.route("**/rest/v1/**", route => route.fulfill({ json: [] }));
  const source = "https://editor-assets.test/source.svg";
  const artwork = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="140"><rect width="100" height="140" fill="#FFD700"/><circle cx="50" cy="70" r="30" fill="#111"/></svg>';
  await page.route("https://editor-assets.test/**", route => route.fulfill({ contentType: "image/svg+xml", body: artwork }));
  let project = { id: "editor-tools", revision: 0, source_url: source, manifest: { version: 1, width: 800, height: 1200, layers: ["Team mark", "Print pattern"].map((name, index) => ({ id: `layer-${index}`, name, url: source, width: 100, height: 140, visible: !index, locked: false, layout: { x: 300 + index * 300, y: 0, scale: 1 }, composition: { x: index * 100, y: 0, scale: 1 } })) } };
  project.manifest.layers = Array.from({length:count},(_,i)=>({id:'layer-'+i,name:'Layer '+(i+1),url:source,width:480,height:832,visible:true,locked:false,layout:{x:300+i%4*260,y:Math.floor(i/4)*300,scale:.3},composition:{x:0,y:0,scale:1.6}}));
  const job = status ? {id:"state-job",status,kind:count ? "split" : "extract",layer_id:count ? "layer-0" : null,request_id:status==="submitting"?null:"existing-request",error:status==="failed"?"The provider could not complete this extraction. Your original artwork is unchanged.":null} : review ? {id:'layout-review',status:'ready',kind:'split',result:{layers:project.manifest.layers,warnings:['The AI output has a different aspect ratio from your source. Layers are centered without stretching. Check their alignment before accepting.']}} : null;
  if(status === "saving") job.result = { enhancement: { version: 1, items: [{status:"done"},{status:"done"},{status:"queued"},{status:"pending"}] } };
  if(review) project.manifest.layers=[];
  let generations = 0;
  await page.route("**/api/design-extract/editor-tools", route => {
    if (route.request().method() === "PATCH") {
      project = { ...project, revision: project.revision + 1, manifest: { ...project.manifest, layers: route.request().postDataJSON().layers } };
      return route.fulfill({ json: { project } });
    }
    if (route.request().method() === "POST") { generations++; return route.fulfill({ status: 400, json: { error: "No AI operations expected" } }); }
    return route.fulfill({ json: { project, job, guidedCutouts: Boolean(count && !job) } });
  });

 return {get generations(){return generations}, setWarnings(warnings){job.result.warnings=warnings}};
}
for(const count of [4,32]) test('fixed Layers sidebar and canvas inspector fit '+count+' layers',async({page})=>{
 test.setTimeout(90000);
 const fixture = await setup(page, count);
 await page.route("**/api/design-extract/editor-tools/finish?*", route => route.fulfill({
   json: { allowance: { state: "locked", remaining: { upscale: count, svg: count } } },
 }));
 await page.setViewportSize({width:1440,height:1000});
 await page.goto('/design-extract/editor-tools');
 await page.getByRole("button", { name: "Close Design Extract guide" }).click();
 const sidebar=page.locator('aside').filter({has:page.getByRole('heading',{name:'Layers',exact:true})});
 const list=page.locator('[class*="layerListViewport"]').first();
 await expect(page.getByRole('textbox',{name:'Search layers',exact:true})).toBeVisible();
 await expect(page.locator('.studio-commandbar-shell[data-position="bottom"]')).toBeVisible();
 const grid = page.getByRole("region", { name: "Design canvas", exact: true });
 await expect(grid).toHaveCSS("background-color", "rgb(17, 19, 21)");
 await expect(grid).toHaveCSS("background-size", "24px 24px");
 await expect(grid).toHaveCSS("background-image", /radial-gradient\(circle, rgba\(244, 244, 241, 0\.08\) 0px, rgba\(244, 244, 241, 0\.08\) 0\.75px, .*0\.9px\)/);
 const barBounds=await page.locator('.studio-commandbar-shell').boundingBox();const canvasBounds=await page.getByRole('region',{name:'Design canvas',exact:true}).boundingBox();expect(barBounds.y).toBeGreaterThan(canvasBounds.y);expect(barBounds.y+barBounds.height).toBeLessThanOrEqual(canvasBounds.y+canvasBounds.height+1);const statusBounds=await page.locator(".studio-statusbar").boundingBox();expect(Math.abs(canvasBounds.y+canvasBounds.height-statusBounds.y)).toBeLessThanOrEqual(1);
 await expect(page.locator('.studio-projectbar')).toHaveCount(0);await expect(page.getByText('Artwork overview',{exact:true})).toHaveCount(0);
 for(const [width,height] of [[1440,1000],[1440,900],[1440,800],[1440,720],[1366,768],[1280,720],[1024,700],[1440,600]]){
  await page.setViewportSize({width,height});await page.evaluate(()=>document.fonts.ready);
  await expect.poll(()=>sidebar.evaluate(e=>{const r=e.getBoundingClientRect();return e.scrollHeight<=e.clientHeight+1&&[...e.querySelectorAll('button,input,select')].filter(b=>!b.closest('[data-layer-scroll]')).every(b=>{const v=b.getBoundingClientRect();return !v.height||v.top>=r.top-1&&v.bottom<=r.bottom+1})})).toBe(true);
  await expect(list.getByRole('button')).toHaveCount(count);
  const toolbar = page.getByRole("toolbar", { name: "Design editing tools" });
  await expect.poll(() => toolbar.evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  for (const name of ["Download all · ZIP", "Export layered PSD"]) {
    const button = sidebar.getByRole("button", { name, exact: true });
    await expect(button).toBeInViewport({ ratio: 1 });
    await button.click({ trial: true });
  }
  await list.getByRole('button').first().click();
  const inspector=page.locator('[data-design-inspector]');await expect(inspector).toBeVisible();
  await expect(sidebar.getByText('Layer properties',{exact:true})).toHaveCount(0);
  await expect.poll(()=>inspector.evaluate(e=>{const p=e.closest('[role="region"]').getBoundingClientRect(),r=e.getBoundingClientRect();return r.top>=p.top&&r.bottom<=p.bottom+1&&r.right<=p.right})).toBe(true);
  const png = inspector.getByRole("button", { name: "Download PNG", exact: true });
  await expect(inspector.getByText("Unlock both once 1 Claw", { exact: true })).toBeVisible();
  if (height < 700) await png.scrollIntoViewIfNeeded();
  await expect(png).toBeInViewport({ ratio: 1 });
  await png.click({ trial: true });
  const bounds = await inspector.boundingBox();
  expect(bounds.y + bounds.height).toBeLessThanOrEqual((await toolbar.boundingBox()).y);
  const before=await page.locator('[data-design-board]').evaluate(e=>getComputedStyle(e).transform);
  const box=await inspector.boundingBox();await page.mouse.move(box.x+20,box.y+10);await page.mouse.wheel(0,-250);await page.waitForTimeout(120);
  expect(await page.locator('[data-design-board]').evaluate(e=>getComputedStyle(e).transform)).toBe(before);
  await inspector.getByRole('button',{name:'Refine layer',exact:true}).click();
  await expect(inspector.getByRole('button',{name:'Refine mask',exact:true})).toBeInViewport({ratio:1});
  await inspector.getByRole('button',{name:'Properties',exact:true}).click();
  if(height===900&&count===4)await page.screenshot({path:'output/design-extract-floating-inspector.png'});
 }
 await expect(list.getByRole('button')).toHaveCount(count);
 const exportsBefore=await sidebar.locator('[class*="exports"]').boundingBox();
 const canvasBefore=await page.locator('[data-design-board]').evaluate(e=>getComputedStyle(e).transform);
 const listBox=await list.boundingBox();await page.mouse.move(listBox.x+listBox.width/2,listBox.y+listBox.height/2);await page.mouse.wheel(0,10000);
 const canScroll=await list.evaluate(e=>e.scrollHeight>e.clientHeight);
 if(canScroll) await expect.poll(()=>list.evaluate(e=>e.scrollTop)).toBeGreaterThan(0);
 else expect(await list.evaluate(e=>e.scrollTop)).toBe(0);
 await expect(list.getByRole('button').last()).toBeInViewport({ratio:1});
 expect(await sidebar.evaluate(e=>e.scrollTop)).toBe(0);
 expect(await sidebar.locator('[class*="exports"]').boundingBox()).toEqual(exportsBefore);
 expect(await page.locator('[data-design-board]').evaluate(e=>getComputedStyle(e).transform)).toBe(canvasBefore);
 expect(fixture.generations).toBe(0);
});
test('extraction review fits without sidebar scrolling',async({page})=>{
 await setup(page,4,true);await page.setViewportSize({width:1440,height:1000});await page.goto('/design-extract/editor-tools');
 const sidebar=page.locator('aside').filter({has:page.getByRole('heading',{name:'Layers',exact:true})});await expect(page.getByRole('heading',{name:'Review extracted layers',exact:true})).toBeVisible();
 for(const height of [1000,800,720,600]){
  await page.setViewportSize({width:1440,height});
  await expect.poll(()=>sidebar.evaluate(e=>e.scrollHeight<=e.clientHeight+1)).toBe(true);
  await expect(page.getByRole('button',{name:'Accept layers',exact:true})).toBeInViewport({ratio:1});await expect(page.getByRole('button',{name:'Discard result',exact:true})).toBeInViewport({ratio:1});
 }
 const seen=new Set();for(let attempts=0;attempts<8;attempts++){
  for(const label of await page.getByRole('button',{name:/^Preview Layer/}).allTextContents())seen.add(label);
  const next=page.getByRole('button',{name:'Next review page',exact:true});if(await next.isDisabled())break;await next.click();
 }
 expect(seen.size).toBe(4);
});

test("generating source fits above the toolbar with Layers closed", async ({ page }) => {
  await setup(page, 0, false, "queued");
  await page.setViewportSize({ width: 1440, height: 650 });
  await page.goto("/design-extract/editor-tools");
  await expect(page.getByRole("progressbar", { name: "Waiting for AI" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Layers", exact: true })).toHaveAttribute("aria-expanded", "false");
  const artwork = await page.getByRole("img", { name: "Original flat design" }).boundingBox();
  const toolbar = await page.getByRole("toolbar", { name: "Design editing tools" }).boundingBox();
  expect(artwork.y + artwork.height).toBeLessThan(toolbar.y);
  expect(Math.abs(artwork.x + artwork.width / 2 - 720)).toBeLessThan(10);
});

for(const status of ['submitting','failed'])test('sidebar recovery controls fit during '+status,async({page})=>{
 await setup(page,4,false,status);await page.setViewportSize({width:1440,height:600});await page.goto('/design-extract/editor-tools');
 const sidebar=page.locator('aside').filter({has:page.getByRole('heading',{name:'Layers',exact:true})});await expect(sidebar).toBeVisible();await page.evaluate(()=>document.fonts.ready);await page.waitForTimeout(150);
 const bounds=await sidebar.evaluate(e=>({client:e.clientHeight,scroll:e.scrollHeight}));console.log(status,bounds);expect(bounds.scroll).toBeLessThanOrEqual(bounds.client+1);
 if(status==='failed'){
  await expect(page.getByRole('button',{name:'Recover existing result',exact:true})).toBeInViewport({ratio:1});
  await page.getByRole('button',{name:'Show saved layers',exact:true}).click();await expect(sidebar.locator('[class*="layerList"] button').first()).toBeVisible();
  await page.getByRole('button',{name:'View extraction issue',exact:true}).click();await expect(page.getByRole('button',{name:'Recover existing result',exact:true})).toBeInViewport({ratio:1});
 }
 if(status==='submitting')await expect(page.getByRole('button',{name:'Reconnect existing request',exact:true})).toBeInViewport({ratio:1});
});

test('automatic enhancement shows progress inside the target artwork and keeps export disabled',async({page})=>{
 const fixture=await setup(page,4,false,"saving");await page.setViewportSize({width:1440,height:600});await page.goto('/design-extract/editor-tools');
 await expect(page.getByRole('region',{name:'Design canvas',exact:true})).toHaveAttribute('aria-busy','true');
 await expect(page.getByRole('status').filter({hasText:'Enhancing your layers'}).first()).toBeVisible();
 await expect(page.getByText('2 of 4 layers finished.',{exact:false})).toBeVisible();
 await expect(page.getByRole('button',{name:'Quick export PSD',exact:true})).toBeDisabled();
 await expect(page.getByRole("button", { name: "Layers", exact: true })).toHaveAttribute("aria-expanded", "false");
 await page.reload();await expect(page.getByText('2 of 4 layers finished.',{exact:false})).toBeVisible();expect(fixture.generations).toBe(0);
 await page.screenshot({path:'output/design-extract-enhancing.png'});
});

test('multiple enhancement fallbacks remain clear and fit in the review sidebar',async({page})=>{
 const fixture=await setup(page,4,true);fixture.setWarnings([
  'The AI output has a different aspect ratio from your source. Check alignment.',
  ...[1,2,3,4].map(i=>`Layer ${i}: Enhancement could not be confirmed. The original extracted layer was kept.`),
 ]);
 await page.setViewportSize({width:1440,height:600});await page.goto('/design-extract/editor-tools');
 await expect(page.getByText('4 layers kept at original quality. Check alignment.',{exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Accept layers',exact:true})).toBeInViewport({ratio:1});
 await expect(page.getByRole('button',{name:'Discard result',exact:true})).toBeInViewport({ratio:1});
 const sidebar=page.locator('aside').filter({has:page.getByRole('heading',{name:'Layers',exact:true})});expect(await sidebar.evaluate(e=>e.scrollHeight<=e.clientHeight+1)).toBe(true);
 expect(fixture.generations).toBe(0);
});
