(()=>{"use strict";
 const standalone=location.search.includes("app=balaai")||window.matchMedia("(display-mode: standalone)").matches||window.navigator.standalone===true;
 if(standalone)document.documentElement.classList.add("balaai-standalone");
 if("serviceWorker" in navigator){window.addEventListener("load",()=>navigator.serviceWorker.register(new URL("balaai-sw.js",document.currentScript?.src||location.href),{scope:new URL("./",document.currentScript?.src||location.href).pathname}).catch(error=>console.warn("BalaAI offline shell registration unavailable:",error)));}
 let installPrompt=null;
 window.addEventListener("beforeinstallprompt",event=>{event.preventDefault();installPrompt=event;});
 function addInstallControl(){
  const card=document.querySelector("#loginScreen .login-card");
  if(card&&!document.getElementById("balaAiInstallButton")){
   const button=document.createElement("button");button.id="balaAiInstallButton";button.type="button";button.textContent="Install BalaAI App";
   const status=document.createElement("div");status.id="balaAiInstallStatus";status.setAttribute("aria-live","polite");
   const footer=card.querySelector(".footer");card.insertBefore(button,footer||null);card.insertBefore(status,footer||null);
   button.addEventListener("click",async()=>{
    if(installPrompt){installPrompt.prompt();const choice=await installPrompt.userChoice;status.textContent=choice?.outcome==="accepted"?"BalaAI installation accepted.":"Installation was not completed.";installPrompt=null;button.textContent="Install BalaAI App";return;}
    status.textContent=/iphone|ipad|ipod/i.test(navigator.userAgent)?"On iPhone/iPad, use Share → Add to Home Screen.":"If installation is unavailable, open your browser menu and choose Install app or Add to Home screen.";
   });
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