import test from 'node:test';
import assert from 'node:assert/strict';
import { renderRealChannelsView } from '../web/src/channels-panel.js';
test('channel cards keep four selected destinations visible and alternate Instagram collapsed; photo class is valid',()=>{
 const make=(platform,remoteId)=>({platform,remoteId,accountKey:platform+':'+remoteId,name:remoteId,state:'CONNECTED',led:{color:'green',power:'ON',label:'Conectado'},avatarProxyUrl:'/api/v1/local/profile-avatar?accountId='+remoteId,isSelectedDestination:remoteId!=='old-ig'});
 const accounts=[make('facebook','fb'),make('instagram','old-ig'),make('youtube','yt'),make('instagram','zernio-ig'),make('tiktok','tt')];
 const brand={id:'brand-1',name:'Marca',accounts,selectedAccounts:{instagram:'zernio-ig'},totals:{connectedPlatforms:4,totalPlatforms:4},avatarProxyUrl:'/api/v1/local/profile-avatar?brandId=brand-1'};
 const html=renderRealChannelsView({brands:[brand],activeBrandId:brand.id,officialMode:true});
 const [visible,alternate]=html.split('<details class="brand-alternatives">');
 assert.equal((visible.match(/data-brand-platform=/g)||[]).length,4);
 assert.equal((visible.match(/data-brand-platform="instagram"/g)||[]).length,1);
 assert.equal((alternate.match(/data-brand-platform=/g)||[]).length,1);
 assert.match(alternate,/old-ig/);
 assert.match(visible,/class="brand-avatar brand-avatar--lg brand-avatar--photo"/);
 assert.match(visible,/class="brand-avatar brand-avatar--sm brand-avatar--photo"/);
 assert.doesNotMatch(visible,/brand-avatar--(?:lg|sm)--photo/);
 assert.match(visible,/data-profile-image/);
});
