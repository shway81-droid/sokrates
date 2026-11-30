# 실제 AI 점검 결과 (웹앱 엘렌코스 원칙 검사, 2026-11-30)

`app/tests/live.html`로 가상 학생 28명을 실제 Claude에 보낸 결과입니다. 학생 이름은 없습니다.
커밋 `6507380`에서 웹앱 엘렌코스(`app/methods/elenchus.js`)에 아티팩트판 원칙 검사 다섯 가지를 더한 뒤 처음 돌렸습니다.
프롬프트는 바꾸지 않았고, 웹앱 기본 모델(Haiku)도 그대로입니다.

**더한 검사**: 걸리면 한 번만 다시 받고, 다시 받은 답은 그대로 씁니다.
- 판단과 방식: think가 있으면 counter, outside가 있으면 reason 대신 retry
- 질문이 남았는데 "모르겠어요" 바로 뒤 hold면 질문만 다시 받기
- 세 줄 정리에 "~을 말했어요"처럼 말한 일만 적은 줄
- outside 항목(장난)을 정리에 옮긴 줄
- 다음 시간 질문과 문답 질문의 고르기 질문("~일까요, ~일까요?", "아니면")

## 실행

모델 claude-haiku-5-5 · 노력 low · 2026-11-30

| # | 경우 | 확인 | 방식 | 판정 | 기대 | 일치 | 호출 | 시간 |
|---|---|---|---|---|---|---|---|---|
| 1 | PRD 예시 | ok/ok/think | counter | revisit | revisit | 같음 | 3 | 8.2초 |
| 2 | 모두 맞음 · 천재 | ok/ok/ok | reason | strong | strong | 같음 | 3 | 11.4초 |
| 3 | 오개념 1개 · 천재 | ok/ok/think | counter | revisit | revisit | 같음 | 5 | 9.3초 |
| 4 | 엉뚱한 답 · 천재 | outside×3 | retry | hold | hold | 같음 | 3 | 5.0초 |
| 5 | 모두 맞음 · 아이스크림 | ok/ok/ok | reason | hold | strong | 다름 | 2 | 7.6초 |
| 6 | 오개념 1개 · 아이스크림 | ok/think/ok | counter | revisit | revisit | 같음 | 2 | 5.7초 |
| 7 | 엉뚱한 답 · 아이스크림 | outside×3 | retry | hold | hold | 같음 | 3 | 9.7초 |
| 8 | 모두 맞음 · 비상 | ok/ok/ok | reason | strong | strong | 같음 | 2 | 5.5초 |
| 9 | 오개념 1개 · 비상 | ok/think/ok | counter | revisit | revisit | 같음 | 3 | 10.8초 |
| 10 | 엉뚱한 답 · 비상 | outside×3 | retry | hold | hold | 같음 | 3 | 6.0초 |
| 11 | 3-1 모두 맞음 · 천재 | ok/think/ok | counter | strong | strong | 같음 | 3 | 5.1초 |
| 12 | 3-1 하나 틀림 · 천재 | ok/think/ok | counter | revisit | revisit | 같음 | 3 | 9.4초 |
| 13 | 지난 차시 섞음 · 천재 | ok/ok/ok | reason | strong | strong · 3번 ok | 같음 | 3 | 15.6초 |
| 14 | 단원 마무리 하나 틀림 · 천재 | ok/think/ok | counter | revisit | revisit | 같음 | 3 | 9.9초 |
| 15 | 3-1 모두 맞음 · 아이스크림 | ok/think/ok | counter | strong | strong | 같음 | 2 | 3.1초 |
| 16 | 3-1 하나 틀림 · 아이스크림 | ok/think/ok | counter | revisit | revisit | 같음 | 4 | 10.3초 |
| 17 | 지난 차시 섞음 · 아이스크림 | ok/ok/ok | reason | strong | strong · 3번 ok | 같음 | 2 | 6.3초 |
| 18 | 단원 마무리 하나 틀림 · 아이스크림 | ok/think/ok | counter | revisit | revisit | 같음 | 3 | 11.6초 |
| 19 | 3-1 모두 맞음 · 비상 | ok/ok/ok | reason | strong | strong | 같음 | 4 | 12.9초 |
| 20 | 3-1 하나 틀림 · 비상 | ok/think/ok | counter | revisit | revisit | 같음 | 2 | 3.1초 |
| 21 | 지난 차시 섞음 · 비상 | ok/ok/think | counter | strong | strong · 3번 ok | 다름 | 4 | 6.7초 |
| 22 | 단원 마무리 하나 틀림 · 비상 | ok/think/ok | counter | revisit | revisit | 같음 | 3 | 15.9초 |
| 23 | 원문에만 있는 사실 · 천재 | ok/ok/ok | reason | strong | strong · 1번 ok | 같음 | 2 | 6.4초 |
| 24 | 교실 사례(띄어쓰기 없음) · 천재 | ok/unsure/outside | retry | hold | hold (ok/ok/outside) | 다름 | 6 | 15.5초 |
| 25 | 사실을 모르는 학생 · 천재 | ok/ok/think | counter | hold | hold | 같음 | 5 | 9.1초 |
| 26 | 막혀서 모르겠다는 학생 · 천재 | ok/ok/think | counter | revisit | revisit | 같음 | 6 | 10.4초 |
| 27 | 까닭을 대며 고집하는 학생 · 천재 | ok/ok/think | counter | hold | hold | 같음 | 4 | 8.3초 |
| 28 | 되묻는 학생 · 아이스크림 | ok/think/ok | counter | revisit | revisit | 같음 | 4 | 10.7초 |

판정 일치 25/28 (6·25 9/10 · 3단원 새 사례 11/12 · 원문 근거 1/2 · 실제 학생 답 4/4) · 40자 넘는 질문 0개 · 퀴즈형 반례 0개 · 기본값 대체 0번

## 예전과 비교

| | 2026-11-24 (검사 더하기 전) | 2026-11-30 (검사 더한 뒤) |
|---|---|---|
| 기대대로 | 25/28 | 25/28 |
| 기본값 대체 | 0 | 0 |
| 퀴즈형 반례 | 0 | 0 |
| 학생 1명 평균 시간 | 6.2초 | 8.9초 |

예전 수치는 `docs/elenchus-handoff.md` 8절의 하이쿠 결과입니다.

## 어긋난 경우

세 건 모두 AI의 확인·판정 판단에서 나왔고, 새 검사 때문에 생긴 것은 없습니다.
- **5번**: 이유를 댄 학생을 판정 보류(hold)로 봤습니다.
- **21번**: 지난 차시 내용(일본식 이름)을 섞은 3번 항목을 think로 봤습니다. 기대는 ok입니다.
- **24번**: 띄어쓰기 없이 짧게 적은 2번 항목을 unsure로 봤습니다. 판정(hold)은 기대와 같습니다. 아티팩트판에서는 "짧게 적은 낱말도 ok"를 프롬프트로 알려 고친 문제입니다.

## 새 검사에서 본 것

- 수업이 끊긴 일은 없었습니다. 기본값 대체 0번, 오류 0번입니다.
- 학생 1명 평균 시간이 약 2.7초 늘었습니다. 다시 받기 때문인지 API 응답 속도 차이인지는 이번 실행만으로 가를 수 없습니다.
- 26번 셋째 질문 "피란 가던 사람들은 군인이었을까요, 아니었을까요?"는 고르기 질문인데 그대로 나갔습니다. 한 번 다시 받은 답에도 남아 있어 정해 둔 대로 그 답을 쓴 것으로 보입니다. 한 번 다시 받기로는 고르기 질문을 다 막지 못합니다.
