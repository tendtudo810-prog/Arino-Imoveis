(function () {
'use strict';
const API=(window.ARINO_API_URL||'https://arino-imoveis-api.onrender.com').replace(/\/+$/,'');
const params=new URLSearchParams(location.search), id=params.get('id');
const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>Array.from(r.querySelectorAll(s));
const money=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:0});
function field(k,v){$$('[data-field="'+k+'"]').forEach(e=>e.textContent=v===null||v===undefined||v===''?'—':String(v));}
function area(v){return v===null||v===undefined||v===''?null:Number(v).toLocaleString('pt-BR',{maximumFractionDigits:2})+' m²';}
function cash(v){return v===null||v===undefined||v===''?null:money.format(Number(v));}
function yesno(v){return v===true||v===1?'Sim':v===false||v===0?'Não':null;}
function address(p){return [[p.logradouro,p.numero,p.complemento].filter(Boolean).join(', '),p.bairro,p.cidade,p.estado].filter(Boolean).join(' · ')||'Localização não informada';}
function gallery(photos,main,title){
 const stage=$('#stage'), thumbs=$('#im-thumbs'), empty=$('#gallery-empty');
 const list=Array.isArray(photos)?photos.filter(p=>p&&p.url):[];
 if(!list.length&&main)list.push({url:main});
 if(!list.length){if(stage)stage.hidden=true;if(empty)empty.hidden=false;if(thumbs)thumbs.replaceChildren();return;}
 if(empty)empty.hidden=true;if(thumbs)thumbs.replaceChildren();
 function choose(photo,button){stage.src=photo.url;stage.alt=title?'Foto de '+title:'Foto do imóvel';stage.hidden=false;$$('button',thumbs).forEach(b=>{const active=b===button;b.classList.toggle('is-active',active);b.setAttribute('aria-pressed',String(active));});}
 list.forEach((photo,i)=>{const b=document.createElement('button');b.type='button';b.setAttribute('aria-label','Ver foto '+(i+1));b.setAttribute('aria-pressed','false');const img=document.createElement('img');img.src=photo.url;img.alt='';img.loading='lazy';b.appendChild(img);b.addEventListener('click',()=>choose(photo,b));thumbs.appendChild(b);if(i===0)choose(photo,b);});
}
function render(p){
 const title=p.titulo||'Imóvel Arino';document.title=title+' | Arino Imóveis';
 field('titulo',title);field('categoria',p.categoria||p.tipo||'Imóvel');field('endereco',address(p));
 field('area',area(p.area));field('areaConstruida',area(p.areaConstruida));field('quartos',p.quartos);field('suites',p.suites);field('banheiros',p.banheiros);field('vagas',p.vagas);
 field('valorCondominio',cash(p.valorCondominio));field('valorIptu',cash(p.valorIptu));field('codigo',p.codigo);
 field('aceitaFinanciamento',yesno(p.aceitaFinanciamento));field('aceitaPermuta',yesno(p.aceitaPermuta));
 field('descricao',p.descricao||'Descrição não informada.');field('finalidade',p.finalidade||'Valor do imóvel');field('preco',cash(p.preco)||'Consulte o valor');
 $$('[data-detail]').forEach(row=>{const v=$('[data-field="'+row.dataset.detail+'"]',row);row.hidden=!v||v.textContent.trim()==='—';});
 const finance=$('#im-status-financiamento');if(finance){finance.textContent=p.aceitaFinanciamento?'Aceita financiamento':'';finance.hidden=!p.aceitaFinanciamento;}
 const wa='https://wa.me/5561996973773?text='+encodeURIComponent('Olá! Tenho interesse no imóvel '+title+' (código '+(p.codigo||p.id||id)+'). Gostaria de mais informações.');
 ['#im-whatsapp','#im-whatsapp-mobile'].forEach(s=>{const a=$(s);if(a)a.href=wa;});
 gallery(p.fotos,p.imagemPrincipal,title);
}
function error(message){const main=$('#imovel');if(!main)return;const n=document.createElement('div');n.className='im-load-error';n.setAttribute('role','alert');n.textContent=message;main.prepend(n);const h=$('[data-field="titulo"]');if(h)h.textContent='Não foi possível carregar este imóvel';}
async function load(){if(!id||!/^\d+$/.test(id)){error('Link inválido. Volte à página de imóveis e selecione um anúncio.');return;}try{const r=await fetch(API+'/api/imoveis/'+encodeURIComponent(id),{headers:{Accept:'application/json'}});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.erro||'Este imóvel não está disponível para visualização.');if(!d.imovel)throw new Error('A API não retornou os dados do imóvel.');render(d.imovel);}catch(e){error(e.message||'Ocorreu um erro ao carregar o imóvel.');}}
const root=document.documentElement,header=$('#hd'),bar=$('#bar');
function scroll(){const y=window.scrollY||0;if(header)header.classList.toggle('is-scrolled',y>8);if(bar){const max=root.scrollHeight-innerHeight;bar.style.transform='scaleX('+(max>0?Math.min(y/max,1):0)+')';}}
addEventListener('scroll',scroll,{passive:true});scroll();
const toggle=$('.hd-search-toggle'),cancel=$('.hd-cancel'),input=$('#hd-q'),clear=$('.hd-clear');
if(toggle&&header&&input)toggle.addEventListener('click',()=>{header.classList.add('is-search');toggle.setAttribute('aria-expanded','true');input.focus();});
if(cancel&&header&&toggle)cancel.addEventListener('click',()=>{header.classList.remove('is-search');toggle.setAttribute('aria-expanded','false');});
if(input&&clear){input.addEventListener('input',()=>clear.hidden=!input.value);clear.addEventListener('click',()=>{input.value='';clear.hidden=true;input.focus();});}
const burger=$('.hd-burger'),drawer=$('#hd-drawer');
function menu(open){if(!drawer||!burger)return;drawer.classList.toggle('is-open',open);drawer.inert=!open;burger.setAttribute('aria-expanded',String(open));burger.setAttribute('aria-label',open?'Fechar menu':'Abrir menu');root.classList.toggle('hd-lock',open);}
if(burger&&drawer){burger.addEventListener('click',()=>menu(burger.getAttribute('aria-expanded')!=='true'));drawer.addEventListener('click',e=>{if(e.target.closest('a'))menu(false);});document.addEventListener('keydown',e=>{if(e.key==='Escape'){menu(false);if(header)header.classList.remove('is-search');}});if(matchMedia){const mq=matchMedia('(min-width: 1100px)');if(mq.addEventListener)mq.addEventListener('change',e=>{if(e.matches)menu(false);});}}
const links=$$('.hd-sub a'),map={};links.forEach(a=>{const href=a.getAttribute('href')||'';if(href.startsWith('#'))map[href.slice(1)]=a;});
if('IntersectionObserver'in window&&links.length){const io=new IntersectionObserver(entries=>entries.forEach(en=>{if(!en.isIntersecting)return;links.forEach(a=>a.removeAttribute('aria-current'));const a=map[en.target.id];if(a){a.setAttribute('aria-current','location');a.scrollIntoView({block:'nearest',inline:'center'});}}),{rootMargin:'-35% 0px -60% 0px'});Object.keys(map).forEach(id=>{const el=document.getElementById(id);if(el)io.observe(el);});}
load();
})();