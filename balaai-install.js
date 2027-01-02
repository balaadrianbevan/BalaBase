(()=>{"use strict";
 const standalone=location.search.includes("app=balaai")||window.matchMedia("(display-mode: standalone)").matches||window.navigator.standalone===true;
 if(standalone)document.documentElement.classList.add("balaai-standalone");
 if("serviceWorker" in navigator){window.addEventListener("load",()=>navigator.serviceWorker.register(new URL("balaai-sw.js",document.currentScript?.src||location.href),{scope:new URL("./",document.currentScript?.src||location.href).pathname}).catch(error=>console.warn("BalaAI offline shell registration unavailable:",error)));}
 let installPrompt=null;
 window.addEventListener("beforeinstallprompt",event=>{event.preventDefault();installPrompt=event;});
 function addChatInstallMenu(){
  const actions=document.querySelector("#bbAssistantPanel .bb-assistant-panel-head .bb-assistant-head-actions");
  if(!actions||document.getElementById("bbAssistantMoreWrap"))return;
  const wrap=document.createElement("div");
  wrap.className="bb-assistant-more";
  wrap.id="bbAssistantMoreWrap";
  const more=document.createElement("button");
  more.type="button";more.id="bbAssistantMore";more.textContent="⋮";
  more.setAttribute("aria-label","More BalaAI options");
  more.setAttribute("aria-haspopup","menu");
  more.setAttribute("aria-expanded","false");
  more.title="More options";
  const menu=document.createElement("div");
  menu.className="bb-assistant-more-menu";menu.id="bbAssistantMoreMenu";
  menu.setAttribute("role","menu");menu.hidden=true;
  const install=document.createElement("button");
  install.type="button";install.id="bbAssistantInstallOption";
  install.setAttribute("role","menuitem");
  install.innerHTML='<span aria-hidden="true">⇩</span><span>Install BalaAI</span>';
  const status=document.createElement("div");
  status.id="bbAssistantInstallStatus";status.setAttribute("role","status");status.setAttribute("aria-live","polite");
  menu.append(install,status);wrap.append(more,menu);
  /* Put the overflow control first so it remains visible on narrow mobile headers. */
  wrap.style.order="-1";
  actions.prepend(wrap);
  actions.scrollLeft=0;
  const close=()=>{menu.hidden=true;more.setAttribute("aria-expanded","false");};
  more.addEventListener("click",()=>{menu.hidden=!menu.hidden;more.setAttribute("aria-expanded",String(!menu.hidden));if(!menu.hidden)install.focus();});
  install.addEventListener("click",async()=>{
   if(installPrompt){
    try{installPrompt.prompt();const choice=await installPrompt.userChoice;status.textContent=choice?.outcome==="accepted"?"BalaAI installation accepted.":"Installation was not completed.";}
    catch(error){status.textContent="The browser could not open the installation prompt. Use the browser menu to install the app.";}
    finally{installPrompt=null;}
   }else{
    status.textContent=/iphone|ipad|ipod/i.test(navigator.userAgent)?"On iPhone/iPad, use Share → Add to Home Screen.":"If installation is available, use your browser menu and choose Install app or Add to Home screen.";
   }
   close();more.focus();
  });
  document.addEventListener("click",event=>{if(!wrap.contains(event.target))close();});
  document.addEventListener("keydown",event=>{if(event.key==="Escape"&&!menu.hidden){close();more.focus();}});
 }
 function openStandaloneAssistant(){
  if(!standalone)return;
  const panel=document.getElementById("bbAssistantPanel");
  if(!panel)return;
  const launcher=document.getElementById("bbAssistantLauncher");
  if(panel.hidden&&launcher)launcher.click();
  const fullscreen=document.getElementById("bbAssistantFullscreen");
  if(fullscreen&&fullscreen.getAttribute("aria-pressed")!=="true")fullscreen.click();
 }
 const mountObserver=new MutationObserver(()=>addChatInstallMenu());
 mountObserver.observe(document.documentElement,{childList:true,subtree:true});
 if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",addChatInstallMenu,{once:true});
 else addChatInstallMenu();
 window.addEventListener("load",addChatInstallMenu,{once:true});
 window.addEventListener("balabase:dashboard-ready",()=>{addChatInstallMenu();if(standalone)setTimeout(openStandaloneAssistant,80)});
 if(standalone){window.addEventListener("load",()=>setTimeout(openStandaloneAssistant,250));}
})();