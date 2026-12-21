/**
 * Reload first-paint support for the time-of-day system. Kept free of React
 * imports so the root (server) layout can inline the script.
 */

/** sessionStorage key for the last applied variables on the home page. */
export const TOD_STORAGE_KEY = "tod-vars";

/**
 * Inline <head> script: on a reload or back/forward visit to the home page,
 * re-apply the variables saved on pagehide (see TimeOfDayController) before
 * first paint. The browser restores the same scroll position, so this matches
 * what the controller computes after hydration and avoids flashing night
 * mid-page. A fresh navigation starts at the top, where the stylesheet's
 * night state is already right.
 */
export const TOD_RESTORE_SCRIPT = `(function(){try{if(location.pathname!=="/")return;var n=performance.getEntriesByType("navigation")[0];if(!n||(n.type!=="reload"&&n.type!=="back_forward"))return;var s=sessionStorage.getItem(${JSON.stringify(TOD_STORAGE_KEY)});if(!s)return;var v=JSON.parse(s),r=document.documentElement.style;for(var k in v)if(/^--(tod|sky|surface|text|text-muted|accent)$/.test(k))r.setProperty(k,String(v[k]));}catch(e){}})();`;
