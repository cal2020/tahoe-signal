// Only expose bounded, controlled transport classifications. Never publish
// arbitrary exception text (it may contain URLs, credentials or request data).
export function sourceTransportFailure(error){
 const message=String(error?.message||'');
 const status=message.match(/^(?:Source returned|HTTP) ([45]\d{2})$/);
 if(status)return {transportFailure:'http-status',httpStatus:Number(status[1])};
 if(error?.name==='TimeoutError'||/^timeout$/i.test(message))return {transportFailure:'timeout'};
 if(error?.name==='AbortError')return {transportFailure:'aborted'};
 return {transportFailure:'network-error'};
}
