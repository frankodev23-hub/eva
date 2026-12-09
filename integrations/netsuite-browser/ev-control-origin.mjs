export const CONTROL_ORIGINS = ['http://localhost:3000','https://cadimportinc.netlify.app','https://cadimport.netlify.app'];
export function canControl(origin,path,type){
 if(path!=='/business/ev-import'||!CONTROL_ORIGINS.includes(origin))return false;
 return ['eva-background-status','eva-background-start','eva-background-pause','eva-background-history','eva-background-mode'].includes(type)||(origin===CONTROL_ORIGINS[0]&&type==='eva-background-clear');
}
