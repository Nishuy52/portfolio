/**
 * Reload first-paint support for the time-of-day system. Kept free of React
 * imports so the root (server) layout can inline the script.
 */

/** sessionStorage key for the last applied variables on the home page. */
export const TOD_STORAGE_KEY = "tod-vars";

/** Every variable the controller writes; a saved state must have all of them. */
export const TOD_VAR_NAMES = ["--tod", "--sky"] as const;

/** The time of day (timeOfDay.ts) at which the navigation goes over from the
 *  night theme to paper: the light is up, between the last pitch and the
 *  first card on the ridge. */
export const DAYLIGHT = 0.63;

/**
 * Plain-JS source (ES5, no dependencies) of `parseTodVars(json)`: returns the
 * saved variables if, and only if, the JSON is an object holding exactly the
 * keys in TOD_VAR_NAMES, `--tod` is a finite number in [0, 1] and every
 * colour is `#rrggbb` or `rgb()` / `rgba()` with in-range channels.
 * Otherwise null, so the caller applies nothing (all-or-nothing).
 *
 * Kept as source text so the exact code that runs in the inline <head>
 * script is also what the unit tests execute.
 */
export const PARSE_TOD_VARS_SOURCE = `function parseTodVars(json){
var names=${JSON.stringify(TOD_VAR_NAMES)};
var v;try{v=JSON.parse(json);}catch(e){return null;}
if(!v||typeof v!=="object"||Object.prototype.toString.call(v)!=="[object Object]")return null;
var keys=Object.keys(v);if(keys.length!==names.length)return null;
var hex=/^#[0-9a-fA-F]{6}$/;
var rgb=/^rgba?\\(\\s*(\\d{1,3})\\s*,\\s*(\\d{1,3})\\s*,\\s*(\\d{1,3})\\s*(?:,\\s*(0|1|0?\\.\\d+|1\\.0+)\\s*)?\\)$/;
var out={};
for(var i=0;i<names.length;i++){
var k=names[i];if(!Object.prototype.hasOwnProperty.call(v,k))return null;
var s=v[k];if(typeof s!=="string")return null;s=s.trim();
if(k==="--tod"){if(!/^\\d+(?:\\.\\d+)?$/.test(s))return null;var n=Number(s);if(!isFinite(n)||n<0||n>1)return null;}
else if(!hex.test(s)){var m=rgb.exec(s);if(!m)return null;
for(var j=1;j<=3;j++)if(Number(m[j])>255)return null;}
out[k]=s;}
return out;}`;

/**
 * Inline <head> script: on a reload or back/forward visit to the home page,
 * re-apply the variables TimeOfDayController saved (see there) before first
 * paint. The browser restores the same scroll position, so this matches what
 * the controller computes after hydration and avoids flashing night
 * mid-page. A fresh navigation starts at the top, where the stylesheet's
 * night state is already right. Invalid or partial saved state applies
 * nothing.
 */
export const TOD_RESTORE_SCRIPT = `(function(){${PARSE_TOD_VARS_SOURCE}try{if(location.pathname!=="/")return;var n=performance.getEntriesByType("navigation")[0];if(!n||(n.type!=="reload"&&n.type!=="back_forward"))return;var s=sessionStorage.getItem(${JSON.stringify(TOD_STORAGE_KEY)});if(!s)return;var v=parseTodVars(s);if(!v)return;var r=document.documentElement.style;for(var k in v)r.setProperty(k,v[k]);if(Number(v["--tod"])>=${DAYLIGHT})document.documentElement.setAttribute("data-daylight","");}catch(e){}})();`;
