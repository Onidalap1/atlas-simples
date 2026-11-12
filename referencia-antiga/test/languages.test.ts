import {describe,it,expect} from 'vitest';
import {streamLanguages} from '../src/languages.js';
import {fromUpstream} from '../src/providers/upstream.js';

describe('rótulos de legendas não são áudio',()=>{
 it.each(['Subtitles: PT-BR','Subtitle Portuguese','Subs: PT-BR','Sub PT-BR','Softsubs PT-BR','Hardsubs PT-BR','Closed Captions PT-BR','English Subtitles','Legendas PT-BR'])('não infere áudio de %s',label=>{
  expect(streamLanguages(undefined,`Show.S01E03 [${label}]`,'test')).toEqual([]);
  const stream=fromUpstream({infoHash:'a'.repeat(40),title:`Show.S01E03 [${label}]`},'test');
  expect(stream?.languages).toEqual([]);
 });
 it('preserva o campo explícito de áudio independente das pistas de legenda',()=>{
  expect(streamLanguages(['pt-br','eng'],'Show [Subtitles: Spanish]','test')).toEqual(['Portuguese (Brazil)','English']);
 });
 it('não confunde palavras de título que contêm sub com indicação de legendas',()=>{
  expect(streamLanguages(undefined,'Substance.2024.PT-BR','test')).toEqual(['Portuguese (Brazil)']);
  expect(streamLanguages(undefined,'Submarine.2010.PT-BR','test')).toEqual(['Portuguese (Brazil)']);
 });
 it('mantém pistas normais de dublagem e idioma sem uma lista de legendas',()=>{
  expect(streamLanguages(undefined,'Show.S01E03.PT-BR','test')).toEqual(['Portuguese (Brazil)']);
  expect(streamLanguages(undefined,'Show.S01E03.Dublado','test')).toEqual(['Portuguese']);
  expect(streamLanguages(undefined,'Show.S01E03.Dual.Audio','test')).toEqual([]);
 });
});
