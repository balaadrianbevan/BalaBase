(()=>{"use strict";
 const standalone=location.search.includes("app=balaai")||window.matchMedia("(display-mode: standalone)").matches||window.navigator.standalone===true;
 if(standalone)document.documentElement.classList.add("balaai-standalone");
 if("serviceWorker" in navigator){window.addEventListener("load",()=>navigator.serviceWorker.register(new URL("balaai-sw.js",document.currentScript?.src||location.href),{scope:new URL("./",document.currentScript?.src||location.href).pathname}).catch(error=>console.warn("BalaAI offline shell registration unavailable:",error)));}
 let installPrompt=null;
 window.addEventListener("beforeinstallprompt",event=>{event.preventDefault();installPrompt=event;});
 function attachInstallControl(parent,buttonId,statusId,primary=false){
  if(!parent)return;
  let button=document.getElementById(buttonId);
  if(!button){
   button=document.createElement("button");button.id=buttonId;button.type="button";button.textContent="Install BalaAI App";
   if(!primary)button.className="secondary";
   parent.append(button);
  }
  let status=document.getElementById(statusId);
  if(!status){status=document.createElement("div");status.id=statusId;status.setAttribute("aria-live","polite");parent.append(status);}
  if(button.dataset.installBound==="true")return;
  button.dataset.installBound="true";
  button.addEventListener("click",async()=>{
   if(installPrompt){
    try{installPrompt.prompt();const choice=await installPrompt.userChoice;status.textContent=choice?.outcome==="accepted"?"BalaAI installation accepted.":"Installation was not completed.";}
    catch(error){status.textContent="The browser could not open the installation prompt. Use the browser menu to install the app.";}
    finally{installPrompt=null;button.textContent="Install BalaAI App";}
    return;
   }
   status.textContent=/iphone|ipad|ipod/i.test(navigator.userAgent)?"On iPhone/iPad, use Share → Add to Home Screen.":"If installation is unavailable, open your browser menu and choose Install app or Add to Home screen.";
  });
 }
 function addInstallControl(){
  if(standalone){
   const header=document.querySelector("#bbAssistantPanel .bb-assistant-head");
   if(header&&!document.getElementById("balaAiStandaloneInstallMount")){
    const mount=document.createElement("div");mount.id="balaAiStandaloneInstallMount";
    mount.style.cssText="display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:9px 20px;background:#0b1b30;border-bottom:1px solid #29415d";
    header.insertAdjacentElement("afterend",mount);
    attachInstallControl(mount,"balaAiStandaloneInstallButton","balaAiStandaloneInstallStatus",true);
    const button=document.getElementById("balaAiStandaloneInstallButton");
    if(button)button.style.cssText="border:1px solid #c99e4a;border-radius:9px;background:#10243b;color:#f8d77d;padding:8px 13px;font-weight:700";
    const status=document.getElementById("balaAiStandaloneInstallStatus");
    if(status)status.style.cssText="font-size:12px;color:#a9bdd8;line-height:1.4";
   }
  }
  const card=document.querySelector("#loginScreen .login-card");
  if(card&&!document.getElementById("balaAiInstallButton")){
   const mount=document.createElement("div");mount.id="balaAiLoginInstallMount";
   const footer=card.querySelector(".footer");card.insertBefore(mount,footer||null);
   attachInstallControl(mount,"balaAiInstallButton","balaAiInstallStatus",true);
  }
  const sidebarButton=document.getElementById("balaAiSidebarInstallButton");
  const sidebarMount=sidebarButton?.parentElement;
  if(sidebarButton&&sidebarMount&&sidebarButton.dataset.installBound!=="true")attachInstallControl(sidebarMount,"balaAiSidebarInstallButton","balaAiSidebarInstallStatus",false,sidebarButton);
  const studio=document.querySelector("#pageContent .bb-chat-settings");
  if(studio&&!document.getElementById("balaAiInstallStudioButton")){
   const mount=document.createElement("div");mount.className="balaai-install-studio-mount";
   studio.appendChild(mount);
   attachInstallControl(mount,"balaAiInstallStudioButton","balaAiInstallStudioStatus");
  }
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
 document.addEventListener("DOMContentLoaded",addInstallControl);
 new MutationObserver(addInstallControl).observe(document.documentElement,{childList:true,subtree:true});
 window.addEventListener("balabase:dashboard-ready",()=>{if(standalone)setTimeout(openStandaloneAssistant,80)});
 if(standalone){window.addEventListener("load",()=>setTimeout(openStandaloneAssistant,250));}
})();