import {describe,it,expect} from 'vitest';
// @ts-expect-error Isolated experiment module, outside production build.
import {declaredPublicPostUrl,publicPostHtml} from '../scripts/bludv-public-post.mjs';
const page='https://bludvfilmes2.xyz/obra-temporada-2/';
const endpoint='https://bludvfilmes2.xyz/wp-json/wp/v2/posts/12345';
const html=`<link rel="alternate" type="application/json" href="${endpoint}"><h1>Obra Temporada 2</h1>`;
const data={id:12345,link:page,content:{protected:false,rendered:'<p>Conteúdo público</p><a href="magnet:?xt=urn:btih:'+'a'.repeat(40)+'">Arquivo</a>'}};
describe('metadados públicos declarados do BluDV',()=>{
 it('extrai somente endpoint declarado na origem da fonte',()=>{expect(declaredPublicPostUrl(html,page)).toBe(endpoint);expect(declaredPublicPostUrl('<h1>Obra</h1>',page)).toBeUndefined();expect(declaredPublicPostUrl(html,'https://evil.test/post')).toBeUndefined();});
 it('aceita o conteúdo público da mesma página com ID correspondente',()=>{const output=publicPostHtml(data,html,page,endpoint);expect(output).toContain('Obra Temporada 2');expect(output).toContain('magnet:?xt=urn:btih:');});
 it.each([
  {id:9999},{link:'https://evil.test/obra-temporada-2/'},{link:'https://bludvfilmes2.xyz/outra-obra/'},{link:page+'?different=1'},
  {content:{protected:true,rendered:'privado'}},{content:{rendered:'sem estado público'}},{content:{protected:false,rendered:'x'.repeat(2*1024*1024+1)}}
 ])('rejeita identidade incompatível ou conteúdo não público',change=>{expect(publicPostHtml({...data,...change},html,page,endpoint)).toBeUndefined();});
 it('não aceita endpoint inventado/parametrizado ou com credenciais',()=>{expect(publicPostHtml(data,html,page,endpoint+'?context=edit')).toBeUndefined();expect(declaredPublicPostUrl(html.replace(endpoint,endpoint+'?context=edit'),page)).toBeUndefined();expect(declaredPublicPostUrl(html.replace(endpoint,endpoint.replace('https://','https://user:pass@')),page)).toBeUndefined();});
});
