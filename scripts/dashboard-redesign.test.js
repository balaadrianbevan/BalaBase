import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
test("dashboard redesign retains the BalaBase brand and responsive visual system",()=>{
 assert.match(html,/Build With Wisdom/);
 assert.match(html,/--gold:#e7b84f/);
 assert.match(html,/@media\(max-width:700px\)/);
 assert.match(html,/hero-panel/);
 assert.match(html,/quick-grid/);
});
test("dashboard provides global search and a separate Platform Guide",()=>{
 assert.match(html,/id="globalSearch"/);
 assert.match(html,/data-page="ai-guide"/);
 assert.match(html,/function renderAiNavigator\(\)/);
 assert.match(html,/id="guideSearch"/);
 assert.match(html,/const field=document\.getElementById\("guideSearch"\)/);
 assert.match(html,/Platform Guide/);
 assert.match(html,/Ask BalaAI/);
});test("overview uses real capability descriptions instead of invented metrics",()=>{
 assert.match(html,/Cloudflare provider configured/);
 assert.match(html,/Under development/);
 assert.match(html,/Instance-bound delivery/);
});test("dashboard inline module parses",()=>{
 const match=html.match(/<script type="module">([\s\S]*?)<\/script>/);
 assert.ok(match);
 assert.doesNotThrow(()=>new vm.Script(match[1]));
});
test("reference-faithful home screen includes the cosmic hero, service cards and guidance rail",()=>{
 assert.match(html,/bb-cosmic-hero/);
 assert.match(html,/HALAL ABBA ALUAH YAHUAH ALAHIYM/);
 assert.match(html,/Platform Guide/);
 assert.match(html,/bb-service-grid/);
 assert.match(html,/bb-assistant-note/);
 assert.match(html,/Enterprise Cloud Console refinement/);
 assert.match(html,/--gold:#d6ad58/);
 assert.match(html,/\.bb-starfield,\.bb-planet,\.bb-gateway\{display:none\}/);
 assert.match(html,/FOR THE GLORY OF YAHUAH/);
});test("reference-faithful dashboard defines compact mobile and tablet layouts",()=>{
 assert.match(html,/@media\(max-width:760px\)/);
 assert.match(html,/@media\(max-width:390px\)/);
 assert.match(html,/grid-template-columns:1fr/);
});

test("overview displays no invented operational status or unmeasured figures",()=>{
 const overview=html.slice(html.indexOf("function renderOverview()"),html.indexOf("async function renderAiStudio()"));
 assert.doesNotMatch(overview,/Independent backend|Authentication <b>Available|Projects <b>Available|Database <b>Available/);
 assert.match(overview,/Measured, not guessed/);
 assert.match(overview,/verified health checks or measured telemetry/);
 assert.match(overview,/No estimated figures/);
});
test("dashboard applies shared typography, spacing, control and focus tokens",()=>{
 assert.match(html,/--bb-space-1:4px/);
 assert.match(html,/--bb-radius-control:10px/);
 assert.match(html,/--bb-focus:0 0 0 3px/);
 assert.match(html,/button:focus-visible,input:focus-visible/);
 assert.match(html,/\.primary,\.secondary,\.menu-button,\.nav-button/);
});

test("dashboard prevents text collisions with constrained grid sizing and safe wrapping",()=>{
 assert.match(html,/Readability and natural scrolling: preserve the reference layout/);
 assert.match(html,/overflow-wrap:anywhere/);
 assert.match(html,/\.bb-section-heading\{flex-wrap:wrap/);
 assert.match(html,/\.bb-service-card\{height:100%;min-height:164px;white-space:normal/);
 assert.match(html,/\.bb-hero-caption\{position:relative;right:auto;bottom:auto/);
});
test("mobile dashboard keeps one natural page scroll and touch-friendly navigation",()=>{
 assert.match(html,/overflow-y:auto/);
 assert.match(html,/-webkit-overflow-scrolling:touch/);
 assert.match(html,/touch-action:pan-y/);
 assert.match(html,/\.layout\{display:block;min-height:calc\(100svh - 64px\)\}/);
 assert.match(html,/\.sidebar\{[\s\S]*?position:fixed/);
 assert.match(html,/backdrop-filter:none/);
});


test("tablet dashboard has dedicated navigation, content, service and quick-start layouts",()=>{
 assert.match(html,/@media \(min-width:761px\) and \(max-width:1100px\)/);
 assert.match(html,/\.sidebar\{width:196px;padding:16px 10px\}/);
 assert.match(html,/\.bb-home-grid\{grid-template-columns:minmax\(0,1fr\);gap:15px\}/);
 assert.match(html,/\.bb-service-grid\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\);gap:11px\}/);
 assert.match(html,/\.bb-quick-steps\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\);gap:10px\}/);
 assert.match(html,/@media \(min-width:900px\) and \(max-width:1100px\)/);
});


test("reference console dashboard has branded hero, assistant rail, compact service cards and typography settings",()=>{
 assert.match(html,/bb-reference-hero/);
 assert.match(html,/bb-reference-grid/);
 assert.match(html,/BalaAI Assistant/);
 assert.match(html,/bb-reference-bottom/);
 assert.match(html,/--bb-font-scale:1/);
 assert.match(html,/font-size:calc\(14px \* var\(--bb-font-scale\)\)/);
 assert.match(html,/--bb-font-scale/);
});

test("mobile navigation is a dismissible off-canvas drawer that leaves the dashboard unobstructed",()=>{
 assert.ok(html.includes("#sidebarBackdrop{display:none}"));
 assert.ok(html.includes("transform:translateX(-105%)"));
 assert.ok(html.includes("#sidebar.open{display:flex!important;transform:translateX(0)"));
 assert.ok(html.includes('id="sidebarBackdrop" type="button" aria-label="Close navigation menu"'));
 assert.ok(html.includes('aria-controls="sidebar" aria-expanded="false"'));
 assert.ok(html.includes("function closeSidebar()"));
 assert.ok(html.includes("function toggleSidebar()"));
 assert.ok(html.includes('addEventListener("click",closeSidebar)'));
 assert.ok(html.includes('event.key==="Escape"'));
});

test("overview restores guided developer quick start and real signed-in account context",()=>{
 assert.match(html,/Developer quick start/);
 assert.match(html,/Create a project/);
 assert.match(html,/Set up your data/);
 assert.match(html,/Configure identity/);
 assert.match(html,/Connect with APIs/);
 assert.match(html,/Platform workspaces/);
 assert.match(html,/13\+ platform workspaces/);
 assert.match(html,/aria-label="Your account overview"/);
 assert.match(html,/user\.email\|\|user\.phone/);
 assert.match(html,/user\.id\|\|user\.userId/);
 assert.match(html,/formatDate\(user\.createdAt\|\|user\.created_at\)/);
 assert.match(html,/bb-quickstart/);
 assert.match(html,/bb-account-overview/);
});

test("technology command centre exposes all ten platform engineering phases",()=>{
 for(const label of ["Authentication","Projects & Apps","Database Engine","Object & File Storage","Backup & Recovery","Hosting & Deployments","Realtime & Events","Platform Guide","Analytics","Security Centre","SDKs & Documentation","Monitoring & Logs","Functions & Jobs"])assert.ok(html.includes(label),label);
 assert.match(html,/phase:"10",title:"Security & Platform Independence"/);
 assert.match(html,/PHASE '\+item\.phase/);
 assert.match(html,/phase:"01",title:"Authentication & Accounts"/);
 assert.match(html,/13\+ platform workspaces/);
});
test("Platform Guide is a static workspace map, not a competing AI navigation chat",()=>{
 assert.match(html,/function renderAiNavigator\(\)/);
 assert.match(html,/id="guideSearch"/);
 assert.match(html,/id="guideAskAssistant"/);
 assert.match(html,/A clear map of the platform/);
 assert.doesNotMatch(html,/id="balaAiChatForm"/);
 assert.doesNotMatch(html,/function localBalaAiGuidance\(/);
});test("global BalaAI Assistant sends authenticated project-scoped multi-turn messages",()=>{
 assert.match(html,/function mountBalaAssistant\(\)/);
 assert.match(html,/apiRequest\("\/api\/ai\/projects\//);
 assert.match(html,/provider:"openai-compatible",messages:requestMessages/);
 assert.match(html,/const instruction="You are BalaAI/);
 assert.match(html,/messages\.slice\(-10\)/);
 assert.match(html,/response\.result/);
});test("BalaAI Assistant reports provider failures without inventing generated answers",()=>{
 assert.match(html,/error\.requestId=typeof data\.requestId==="string"\?data\.requestId:null/);
 assert.match(html,/Request ID: "\+error\.requestId/);
 assert.match(html,/The response could not be generated/);
 assert.doesNotMatch(html,/messages\.push\(\{role:"assistant",text:reason\}\)/);
});test("engineering hubs disclose when dashboard controls are not exposed",()=>{
 assert.match(html,/No restore, rollback, cutover or production data mutation is initiated here/);
 assert.match(html,/Arbitrary uploaded scripts are never executed/);
 assert.match(html,/does not invent traffic, latency or capacity metrics/);
 assert.match(html,/data-guide-page=/);
});

test("BalaAI context stays bounded and the fixed navigation remains scrollable",()=>{
 assert.match(html,/messages\.slice\(-10\)/);
 assert.match(html,/11500/);
 assert.match(html,/max-height:calc\(100vh - 76px\);overflow-y:auto/);
});test("dashboard typography is readable and respects the saved font-size preference",()=>{
 for(const rule of ["font-size:calc(15px * var(--bb-font-scale,1))","font-size:calc(14px * var(--bb-font-scale,1))","font-size:calc(13px * var(--bb-font-scale,1))","min-height:48px","font-size:15px"])assert.ok(html.includes(rule),rule);
 assert.match(html,/--bb-font-scale:1/);
 assert.match(html,/font-size:calc\(14px \* var\(--bb-font-scale\)\)/);
 assert.match(html,/font-size:calc\(15px \* var\(--bb-font-scale,1\)\)/);
});


test("API Playground uses authenticated project-scoped database endpoints and renders safe responses",()=>{
 assert.match(html,/async function renderApiPlayground\(\)/);
 assert.match(html,/data-page="api-playground"/);
 assert.match(html,/api-playground/);
 for(const action of ["collections","createCollection","records","createRecord","readRecord","updateRecord","deleteRecord"])assert.ok(html.includes('value="'+action+'"'),action);
 assert.match(html,/apiRequest\(item\.path\(\),\{method:item\.method/);
 assert.match(html,/responseBox\.textContent=JSON\.stringify\(result,null,2\)/);
 assert.match(html,/window\.confirm\("Delete this record from the selected project\?/);
 assert.match(html,/arbitrary URLs cannot be submitted/);
 assert.match(html,/function refreshPath\(\)/);
});


test("Functions workspace submits and inspects authenticated project-scoped queue jobs without executing user code",()=>{
 assert.match(html,/async function renderFunctions\(\)/);
 assert.match(html,/api\/functions\/projects\//);
 assert.match(html,/functionName,payload:data,maxAttempts:Number\(attempts\.value\)/);
 assert.match(html,/trusted worker queue/);
 assert.match(html,/durable SQLite leases/);
});
test("Monitoring workspace displays live health and readiness without invented telemetry",()=>{
 assert.match(html,/async function renderObservability\(\)/);
 assert.match(html,/fetch\(apiUrl\("\/health"\)/);
 for(const field of ["authentication","database","fileStorage","recovery","realtime","ai","compute","observability","security"])assert.ok(html.includes("data.runtime?."+field),field);
 assert.match(html,/does not invent traffic, latency or capacity metrics/);
 assert.match(html,/Application log search, trace correlation, historical metrics and alert delivery are not yet exposed/);
});


test("API Playground supports real atomic database transactions with deletion confirmation",()=>{
 assert.match(html,/value="transaction"/);
 assert.match(html,/\/api\/database\/projects\/.*\/transactions/);
 assert.match(html,/This atomic transaction includes record deletions/);
 assert.match(html,/1–50 operations/);
});
test("Backup and Recovery workspace reads real backup targets and restore readiness without mutating production",()=>{
 assert.match(html,/async function renderRecovery\(\)/);
 assert.match(html,/fetch\(apiUrl\("\/health"\)/);
 for(const field of ["databaseBackups","remoteRestore","persistence","fileTarget?.additional"])assert.ok(html.includes(field),field);
 assert.match(html,/No restore, rollback, cutover or production data mutation is initiated here/);
 assert.match(html,/measured isolated restore drill/);
});
test("Monitoring exposes the configured remote file content provider separately from metadata and quotas",()=>{
 assert.match(html,/Content: \"\+String\(data\.runtime\?\.fileStorage\?\.contentStore/);
 assert.match(html,/contentStorageMode/);
});


test("Analytics workspace reads real project API keys, file metadata, storage quota and AI usage",()=>{
 assert.match(html,/async function renderAnalytics\(\)/);
 for(const endpoint of ["/api/projects/","/api/storage/projects/","/quota","/api/ai/projects/","/usage?limit=200"])assert.ok(html.includes(endpoint),endpoint);
 assert.match(html,/No synthetic traffic or estimated capacity is shown/);
 assert.match(html,/quota ledger/);
 assert.match(html,/recorded daily request and character counters/);
});


test("Functions workspace exposes only trusted tasks and renders inspectable job results",()=>{
 const section=html.slice(html.indexOf("async function renderFunctions()"),html.indexOf("\nasync function ",html.indexOf("async function renderFunctions()")+30));
 assert.match(section,/platform\.health-check/);
 assert.match(section,/platform\.project-storage-report/);
 assert.match(section,/platform\.ai-provider-status/);
 assert.match(section,/jobs\?limit=50/);
 assert.match(section,/jobs\/\"\+encodeURIComponent\(jobId\)/);
 assert.match(section,/fnJobDetail/);
 assert.match(section,/durable SQLite leases/);
 assert.doesNotMatch(section,/value="example\.process"/);
});

test("Monitoring displays measured realtime retention and trusted worker counters", () => {
 assert.match(html,/retainedEvents/);
 assert.match(html,/publishedEvents/);
 assert.match(html,/activeSubscribers/);
 assert.match(html,/compute\?\.worker\?\.succeeded/);
 assert.match(html,/compute\?\.worker\?\.failed/);
 assert.match(html,/Trusted platform tasks only/);
});


test("Monitoring displays measured request volume, errors and latency aggregates", () => {
 assert.match(html,/requestsTotal/);
 assert.match(html,/serverErrorsTotal/);
 assert.match(html,/clientErrorsTotal/);
 assert.match(html,/averageDurationMs/);
 assert.match(html,/maxDurationMs/);
 assert.match(html,/No synthetic traffic or estimated capacity is shown/);
});


test("Monitoring displays database transaction, storage connection and backup evidence", () => {
 assert.match(html,/transactions\?\.committed/);
 assert.match(html,/transactions\?\.failed/);
 assert.match(html,/quotaConnected/);
 assert.match(html,/fileSnapshotBytes/);
 assert.match(html,/remoteStorageVerified/);
});


test("API Management exposes atomic key rotation and one-time replacement token handling", () => {
 assert.match(html,/data-api-rotate/);
 assert.match(html,/\/rotate/);
 assert.match(html,/Rotating API key atomically/);
 assert.match(html,/previous token is revoked/);
 assert.match(html,/Copy the replacement now/);
});

test("API Management and other workspaces use consistent dark form-control surfaces",()=>{
 assert.match(html,/#dashboard input:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\)/);
 assert.match(html,/#dashboard select/);
 assert.match(html,/#dashboard textarea/);
 assert.match(html,/background-color:#09182a!important/);
 assert.match(html,/border:1px solid #294766!important/);
 assert.match(html,/::placeholder/);
 assert.match(html,/accent-color:var\(--blue2\)/);
});

test("File Storage file picker uses a dark branded native upload button",()=>{
 assert.match(html,/#dashboard input\[type="file"\]/);
 assert.match(html,/::file-selector-button/);
 assert.match(html,/::-webkit-file-upload-button/);
 assert.match(html,/background:#123b61/);
});
test("API permission checkboxes and radio controls use accessible dark selected and focus states",()=>{
 assert.match(html,/appearance:none/);
 assert.match(html,/input\[type="checkbox"\]:checked::after/);
 assert.match(html,/input\[type="radio"\]:checked::after/);
 assert.match(html,/input\[type="checkbox"\]:focus-visible/);
 assert.match(html,/#apiKeyScopes label/);
});


test("BalaBase has a persistent personal assistant separate from the platform guide",()=>{
 assert.match(html,/id="bbAssistantLauncher"/);
 assert.match(html,/id="bbAssistantPanel"/);
 assert.match(html,/BalaAI Assistant/);
 assert.match(html,/role="dialog" aria-label="BalaAI personal assistant"/);
 assert.match(html,/id="bbAssistantForm"/);
 assert.match(html,/api\/ai\/projects\//);
 assert.match(html,/data-open-assistant/);
 assert.match(html,/data-open-assistant-prompt/);
 assert.match(html,/function mountBalaAssistant\(\)/);
 assert.match(html,/function showLogin\(\).*bbAssistantPanel/);
 assert.match(html,/webkitSpeechRecognition/);
 assert.match(html,/speechSynthesis/);
 assert.match(html,/SpeechSynthesisUtterance/);
 assert.match(html,/bb-assistant-speak/);
 assert.match(html,/let busy=false,projects=\[\],voiceRecognition=null,callMode=false/);
 assert.match(html,/id="bbAssistantCall"/);
 assert.match(html,/function setCallMode\(active\)/);
 assert.match(html,/function startCallListening\(\)/);
 assert.match(html,/function speakCallReply\(text\)/);
 assert.match(html,/callSpeaking=true/);
 assert.match(html,/callSpeaking\\|\\|voiceRecognition/);
 assert.match(html,/function stopVoiceInput\(\)/);
 assert.match(html,/window\.addEventListener\("balabase:signout",\(\)=>\{setCallMode\(false\);stopVoiceInput\(\)\}/);
 assert.match(html,/if\(!open\)\{setCallMode\(false\);stopVoiceInput\(\)/);
 assert.match(html,/dispatchEvent\(new Event\("balabase:signout"\)\)/);
});

test("navigation is grouped into stable workspace, backend, build, operations and account areas",()=>{
 for(const group of ["WORKSPACE","BACKEND","BUILD & AUTOMATE","OPERATIONS","ACCOUNT & SECURITY"])assert.ok(html.includes(group),group);
 assert.match(html,/<nav class="bb-primary-nav" aria-label="Main navigation">/);
 assert.match(html,/data-page="ai">◈ &nbsp; AI Studio/);
 assert.match(html,/data-page="ai-guide">⌖ &nbsp; Platform Guide/);
});

test("assistant visual system uses solid readable surfaces and responsive controls",()=>{
 assert.match(html,/\.bb-assistant-panel\{position:fixed/);
 assert.match(html,/background:#101d2d/);
 assert.match(html,/\.bb-assistant-composer textarea:focus/);
 assert.match(html,/@media\(max-width:760px\)\{\.bb-assistant-launcher/);
 assert.match(html,/prefers-reduced-motion:reduce/);
});


test("BalaAI assistant exposes a project-scoped provider connection check",()=>{
 assert.match(html,/id="bbAssistantCheckProvider"/);
 assert.match(html,/Check connection/);
 assert.match(html,/api\/ai\/projects\/"\+encodeURIComponent\(project\.value\)\+"\/providers/);
 assert.match(html,/AI provider connected/);
});


test("BalaAI launcher uses the custom intelligence emblem instead of the generic sparkle",()=>{
 assert.match(html,/bb-assistant-launcher-mark\" aria-hidden=\"true\"><svg/);
 assert.match(html,/bb-assistant-launcher-mark svg\{display:block;width:22px;height:22px/);
});


test("BalaAI send button follows message input and does not remain locked when no project is selected",()=>{
 assert.match(html,/function updateSendState\(\)\{send\.disabled=busy\|\|!input\.value\.trim\(\)\}/);
 assert.match(html,/input\.addEventListener\("input",updateSendState\)/);
 assert.match(html,/function updateSendState\(\)\{send\.disabled=busy\|\|!input\.value\.trim\(\)\}/);
 assert.match(html,/input\.addEventListener\("input",updateSendState\)/);
 assert.ok(html.includes('Personal chat · no project required'));
 assert.ok(html.includes('const endpoint=project.value?"/api/ai/projects/"+encodeURIComponent(project.value)+"/generate":"/api/ai/personal/generate"'));
 assert.ok(html.includes('project.value=""'));
});

test("BalaBase displays a branded startup screen while the authenticated session is checked",()=>{
 assert.match(html,/id="startupScreen" role="status"/);
 assert.match(html,/Preparing your workspace securely/);
 assert.match(html,/document\.getElementById\("startupScreen"\)\?\.classList\.add\("hidden"\)/);
});
test("BalaAI launcher and assistant header use the animated living lapis lazuli emblem",()=>{
 assert.match(html,/bb-ai-core-mark/);
 assert.match(html,/lapis-body/);
 assert.match(html,/lapis-gold/);
 assert.match(html,/@keyframes bbLapisSpark/);
 assert.match(html,/@keyframes bbLapisPulse/);
 assert.doesNotMatch(html,/bb-leaf-stem|bbLeafUnfurl|bbAiOrbit|bbAiPulse/);
 assert.match(html,/prefers-reduced-motion:reduce/);
});
test("BalaAI send control follows typed input and displays an explicit sending state",()=>{
 assert.match(html,/function updateAssistantSendState\(\)/);
 assert.match(html,/input\.addEventListener\("input",updateAssistantSendState\)/);
 assert.match(html,/send\.textContent=busy\?"Sending…":"Send"/);
});

test("successful sign-in always renders Overview before dismissing the startup screen",()=>{
 const show=html.slice(html.indexOf("function showDashboard()"),html.indexOf("function showLogin()"));
 assert.match(show,/pageContent\.replaceChildren\(\)/);
 assert.match(show,/currentPage=""/);
 assert.match(show,/startBackNavigation\(\)/);
 assert.ok(show.indexOf("startBackNavigation()")<show.indexOf('document.getElementById("startupScreen")?.classList.add("hidden")'));
});
test("BalaAI identity uses a faceted living lapis lazuli gemstone with animated gold inclusions",()=>{
 assert.match(html,/lapis-body/);
 assert.match(html,/lapis-facet/);
 assert.match(html,/lapis-vein/);
 assert.match(html,/lapis-gold/);
 assert.match(html,/bbLapisPulse/);
 assert.doesNotMatch(html,/bb-leaf-stem|bbLeafUnfurl|bbAiOrbit|bbAiPulse/);
});
test("BalaAI call identity reuses the exact faceted lapis lazuli brand emblem",()=>{
 const callStage=html.slice(html.indexOf('id="bbAssistantCallStage"'),html.indexOf('id="bbAssistantThread"'));
 const brandMark=html.match(/<svg class="bb-ai-core-mark" viewBox="0 0 64 72"[\s\S]*?<\/svg>/);
 assert.ok(brandMark,"shared BalaAI lapis mark exists");
 assert.ok(callStage.includes(brandMark[0]),"call stage uses the same SVG markup as the assistant brand");
 assert.match(callStage,/class="lapis-body"/);
 assert.match(callStage,/class="lapis-gold"/);
 assert.match(html,/@keyframes bbLapisGlint/);
});
test("sign-in guarantees a visible Overview before mounting optional assistant UI",()=>{
 const show=html.slice(html.indexOf("function showDashboard()"),html.indexOf("function showLogin()"));
 assert.ok(show.indexOf("startBackNavigation()")<show.indexOf("mountBalaAssistant()"));
 assert.match(show,/let overviewReady=false/);
 assert.match(show,/if\(!overviewReady\)/);
 assert.match(show,/Your BalaBase workspace is ready/);
 assert.match(show,/bbOverviewRetry/);
 assert.ok(show.indexOf("mountBalaAssistant()")<show.indexOf('document.getElementById("startupScreen")?.classList.add("hidden")'));
});

test("Lapis BalaAI workspace supports full-screen mode and advanced voice controls",()=>{assert.match(html,/Lapis Intelligence workspace refinement/);assert.match(html,/id="bbAssistantFullscreen"/);assert.match(html,/function setFullscreen\(fullscreen\)/);assert.match(html,/id="bbAssistantVoiceDialog"/);assert.match(html,/id="bbAssistantVoiceRate"/);assert.match(html,/id="bbAssistantVoicePitch"/);assert.match(html,/id="bbAssistantVoiceVolume"/);assert.match(html,/voiceSettings\.voiceURI/);assert.match(html,/recognition\.lang=voiceSettings\.language/);assert.match(html,/bb-assistant-panel\.is-fullscreen/)});

test("dashboard restores visited workspaces on back navigation without rerunning their data loaders",()=>{
 assert.match(html,/const pageViewCache=new Map\(\)/);
 assert.match(html,/pageViewCache\.set\(previous,saved\)/);
 assert.match(html,/pageContent\.replaceChildren\(cached\)/);
 assert.match(html,/function renderPageContent\(page\)/);
});
test("dashboard uses the full available workspace width and a dimensional animated Lapis emblem",()=>{
 assert.match(html,/#dashboard \.main\{max-width:none;width:100%/);
 assert.match(html,/grid-template-columns:minmax\(0,1fr\) 300px/);
 assert.match(html,/@keyframes bbLapisFloat/);
 assert.match(html,/@keyframes bbLapisAura/);
 assert.match(html,/prefers-reduced-motion:reduce/);
});

test("Authentication navigation renders a signed-in account workspace instead of a blank page",()=>{
 assert.match(html,/function renderModule\(page\)/);
 assert.match(html,/if\(page==="users"\)/);
 assert.match(html,/Signed-in account/);
 assert.match(html,/Authenticated on this device/);
 assert.match(html,/Secure HttpOnly session cookie/);
 assert.match(html,/data-auth-security/);
});
test("registered dashboard modules always render a visible fallback workspace",()=>{
 assert.match(html,/Workspace unavailable/);
 assert.match(html,/full management controls are not yet exposed/);
 assert.match(html,/no simulated status or unimplemented controls/);
});

test("BALA AI has a dedicated project-first app builder and publishing workspace",()=>{
 assert.match(html,/id="startBalaAiProject"/);
 assert.match(html,/name:"BALA AI"/);
 assert.match(html,/bala-ai-builder/);
 assert.match(html,/function renderBalaAiBuilder\(\)/);
 assert.match(html,/data-open-builder/);
 assert.match(html,/Publishing not enabled yet/);
 assert.match(html,/balaAiBuilderProjectId/);
});
test("BALA AI builder carries the selected project into BalaAI Studio",()=>{
 assert.match(html,/if\(balaAiBuilderProjectId&&projects\.some\(project=>project\.id===balaAiBuilderProjectId\)\)projectSelect\.value=balaAiBuilderProjectId/);
 assert.match(html,/Open BalaAI Studio/);
 assert.match(html,/View Hosting & Deployments/);
});


test("BalaAI call mode is a focused full-screen voice surface with no colliding chat controls",()=>{
 assert.match(html,/id="bbAssistantCallStage"/);
 assert.match(html,/id="bbAssistantCallState"/);
 assert.match(html,/id="bbAssistantCallTranscript"/);
 assert.match(html,/id="bbAssistantHangup"/);
 assert.match(html,/\.bb-assistant-panel\.is-calling \.bb-assistant-thread/);
 assert.match(html,/\.bb-assistant-panel\.is-calling \.bb-assistant-composer/);
 assert.match(html,/@media\(max-width:760px\)\{\.bb-assistant-panel/);
});
test("BalaAI voice dictation renders interim speech while listening and retains final transcript",()=>{
 assert.match(html,/recognition\.interimResults=true/);
 assert.match(html,/recognition\.continuous=true/);
 assert.match(html,/callFinalTranscript\+=part/);
 assert.match(html,/callTranscript\.textContent=visible/);
 assert.match(html,/Live voice typing is not supported/);
 assert.match(html,/Voice captured\. Review your message and press Send/);
});
test("Overview adds responsive, real workspace shortcuts without fabricated usage metrics",()=>{
 assert.match(html,/bb-overview-spotlight/);
 assert.match(html,/data-home-page="projects"/);
 assert.match(html,/data-home-page="database"/);
 assert.match(html,/data-open-assistant/);
 assert.match(html,/data-home-page="storage"/);
 assert.match(html,/@media\(max-width:980px\)\{\.bb-overview-spotlight/);
 assert.match(html,/@media\(max-width:520px\)\{\.bb-overview-spotlight/);
});


test("BalaAI voice call uses pause-based turn detection, speaks replies and allows a spoken interruption",()=>{
 assert.match(html,/callSilenceTimer=setTimeout\(\(\)=>\{if\(voiceRecognition===recognition\)\{try\{recognition\.stop\(\)/);
 assert.match(html,/function speakCallReply\(text\)/);
 assert.match(html,/window\.speechSynthesis\.speak\(utterance\)/);
 assert.match(html,/id="bbAssistantInterrupt"/);
 assert.match(html,/startCallListening\(\)\}\);/);
});
test("BalaAI streams generated text into the conversation as provider deltas arrive",()=>{
 assert.match(html,/async function apiStreamRequest\(path/);
 assert.match(html,/Accept":"text\/event-stream"/);
 assert.match(html,/event\.type==="delta"/);
 assert.match(html,/answerNode\.textContent=answer/);
 assert.match(html,/status\.textContent="BalaAI is responding…"/);
});
test("BalaAI mobile header keeps its main actions on one scrollable row",()=>{
 assert.match(html,/flex-wrap:nowrap;overflow-x:auto/);
 assert.match(html,/bb-assistant-head-actions::-webkit-scrollbar/);
 assert.match(html,/bbAssistantCall:after\{content:"Call"/);
});
test("BalaAI call emblem shares the original faceted lapis lazuli mark",()=>{
 const callStage=html.slice(html.indexOf('id="bbAssistantCallStage"'),html.indexOf('id="bbAssistantThread"'));
 assert.match(callStage,/class="bb-ai-core-mark"/);
 assert.match(callStage,/class="lapis-body"/);
 assert.match(callStage,/class="lapis-facet"/);
 assert.match(callStage,/class="lapis-gold"/);
 assert.doesNotMatch(callStage,/linearGradient id="bbNthMetal"/);
 assert.doesNotMatch(html,/DC Comics|Injustice|Nth Metal logo/);
});

test("BalaAI floating crystal launcher is larger, legible and visibly alive on mobile",()=>{
 assert.match(html,/\.bb-assistant-launcher\{[\s\S]*?min-height:76px/);
 assert.match(html,/\.bb-assistant-launcher-mark\{[\s\S]*?width:54px;height:54px/);
 assert.match(html,/\.bb-assistant-launcher-mark:after/);
 assert.match(html,/@keyframes bbLapisSweep/);
 assert.match(html,/@keyframes bbLapisLivingGlow/);
 assert.match(html,/@media\(max-width:760px\)[\s\S]*?width:78px;height:78px/);
 assert.match(html,/\.bb-assistant-launcher-mark svg\{[\s\S]*?width:52px;height:54px/);
 assert.match(html,/#bbAssistantCall:before/);
 assert.match(html,/prefers-reduced-motion:reduce[\s\S]*?bb-assistant-launcher-mark:after/);
});
