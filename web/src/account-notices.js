export const ACCOUNT_HELP=Object.freeze({
 INVALID_ACCOUNT_INPUT:'Pega el Access Token completo, no el App ID, Client ID ni API Key.',
 INVALID_API_VERSION:'Selecciona una versión Graph API válida (por ejemplo v27.0).',
 TOKEN_EXPIRED:'El token caducó o no es válido. Genera un nuevo token de usuario.',
 TOKEN_OR_PERMISSION_INVALID:'Comprueba el token, los permisos y la cuenta autorizada.',
 PERMISSIONS_MISSING:'Faltan permisos o acceso a la cuenta de destino. Revisa la autorización oficial.',
 API_QUOTA_OR_RATE_LIMIT:'Límite de API alcanzado. Revisa la cuota antes de volver a intentar.',
 PROVIDER_UNAVAILABLE:'No se pudo contactar al proveedor. Revisa Internet y vuelve a intentar.',
 PROVIDER_REQUEST_FAILED:'El proveedor rechazó la solicitud. Comprueba el token, los permisos y la versión.',
 PROVIDER_RESPONSE_INVALID:'Respuesta inesperada del proveedor. Revisa la API oficial.',
 LOCAL_ACCOUNT_CHECK_DISABLED:'Detén la demo e inicia PRUEBA_OFICIAL.bat o el comando oficial local.',
 NO_ACCOUNTS:'No se encontraron cuentas. Comprueba roles, páginas autorizadas o vínculo de Instagram.',
 CSRF_OR_METHOD:'Recarga la aplicación y vuelve a realizar la prueba.',
 DEMO_SESSION_REQUIRED:'La sesión local expiró. Recarga la aplicación.',
 UNKNOWN:'No se completó la verificación. Revisa la conexión local.'
});
export const accountHelp=code=>ACCOUNT_HELP[code]??ACCOUNT_HELP.UNKNOWN;
export function createAccountNotices({now=Date.now,ttl=86400000}={}){
 const rows=new Map();
 const list=channel=>{const t=now();for(const [key,row] of rows)if(row.at+ttl<=t)rows.delete(key);return [...rows.values()].filter(r=>r.channel===channel).sort((a,b)=>b.at-a.at);};
 return {record(channel,platform,code){if(!['facebook','instagram','youtube'].includes(platform))return;const safe=Object.hasOwn(ACCOUNT_HELP,code)?code:'UNKNOWN';rows.set(channel+':'+platform,{channel,platform,code:safe,text:accountHelp(safe),at:now()});list(channel);},resolve(channel,platform){rows.delete(channel+':'+platform);},list,clear(channel){for(const [key,row] of rows)if(row.channel===channel)rows.delete(key);}};
}
