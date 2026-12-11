// 운영 DB 점검 스크립트가 고정 SELECT만 실행하는지 확인(네트워크 없음).
import { QUERIES, assertReadOnly } from './prod-db-readonly-check.mjs';
const fails = [];
const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`); if (!ok) fails.push(label); };
check(Object.values(QUERIES).every((q) => { try { assertReadOnly(q); return true; } catch { return false; } }), '등록된 조회는 모두 읽기 전용');
for (const bad of ['delete from public.properties', 'select 1; drop table x', 'update public.properties set x=1', 'with a as (select 1) insert into t select * from a'])
  check((() => { try { assertReadOnly(bad); return false; } catch { return true; } })(), `거부: ${bad}`);
check(!Object.values(QUERIES).some((q) => /\b(name|contact|message|email|phone)\b/i.test(q.replace(/table_name|relname/g, ''))), '개인정보 열(이름·연락처·내용·이메일·전화)은 조회하지 않음');
process.exit(fails.length ? 1 : 0);
