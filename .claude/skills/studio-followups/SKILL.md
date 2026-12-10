---
name: studio-followups
description: Life_ins_Doc_Convert_Studio 의 후속 확인 — 뒤로 미룬 업데이트·확인(Next.js 최신판 · npm 취약점 · ~/.npmrc before 날짜 · 패키지 새 판 · React Compiler 경고 · CDN 에 글자로 적은 판 · 배포 확인 · 사람에게 물을 것)을 .claude/followups.json 에 모아 두고, 기한마다 scripts/followups.mjs 로 다시 조사해 「제안할 것」을 알린다. 세션 시작 때 "[후속 확인] 기한이 된 항목" 알림이 보이거나, "업데이트 확인" · "후속 확인" · "미룬 것 다시 조사" · "업데이트할 것 있어?" · "나중에 다시 보자" 같은 요청이면 이 스킬을 쓴다. 작업하다 뒤로 미룬 일이 생겨도 여기 목록에 넣는다.
---

# studio-followups — 미룬 업데이트를 기한마다 다시 조사하고 제안한다

목록 `.claude/followups.json`(커밋) · 마지막 확인 결과 `.claude/followups.local.json`(이 PC 만, git 에 안 올림) · 스크립트 `scripts/followups.mjs` · 시험 `tests/followups.test.ts`.
세션을 시작할 때마다 훅(`.claude/settings.json` 의 SessionStart)이 `--hook` 을 돌려 **기한이 된 항목만** 짧게 알린다(네트워크 없음, 없으면 아무것도 쓰지 않는다).

## 지키는 것

- **읽기만 한다.** 스크립트는 아무것도 설치하지 않고 `~/.npmrc` 를 고치지 않는다. 업데이트 · 설치 · 코드 고치기는 **제안까지** — 테드가 정한 뒤에 한다.
- `--before` 는 Next.js 를 올리는 명령에만 쓴다(전역 규칙). 다른 패키지의 고친 판이 before 에 막히면 날짜를 옮길지 · 그 패키지에만 써도 될지 **테드에게 묻는다**.
- 테드의 요청을 먼저 처리한다. 알림은 답의 끝에 한두 줄로.
- 사내 자료(`private/`) · 회사 이름이 든 경로는 제안 글에도 옮겨 적지 않는다. `--done`(과 `once` 항목의 `--checked`) 메모는 커밋하는 목록의 `closedNote` 로 들어가므로 더욱 그렇다(주기 항목의 `--checked` 메모는 이 PC 의 상태에만).

## 기한 알림을 받았을 때

1. 이 저장소에서 **코드 작업을 하는 대화**면 `node scripts/followups.mjs` 를 백그라운드로 돌린다(npm audit · outdated · eslint 를 읽기만 — 몇 분 걸린다). 끝나면 「제안할 것」만 답의 끝에 알린다.
2. **질문에 답만 하는 대화**면 돌리지 않고 끝에 한 줄 — 「후속 확인 N건 기한 — 확인할까요?」.
3. `ask` 항목은 그 `how` 대로 테드에게 묻는다. `claude` 항목은 `how` 대로 Claude 가 조사해 결과를 알린다.
4. 처리한 뒤 표시한다 — 그래야 다음 기한이 밀린다.
   - 주기 항목을 확인함: `--checked <id> "<한 줄 결과>"`
   - 한 번만 할 일(`once`)을 끝냄 · 더 볼 필요 없음: `--done <id> "<결과>"` (`once` 항목은 `--checked` 도 끝낸다)
   - 테드가 "나중에" 라고 하거나 답이 없음: `--snooze <id> 7` — 같은 질문을 매 세션 되풀이하지 않는다.
5. 목록(`.claude/followups.json`)이 바뀌면(새 취약점이 저절로 더해짐 · 저절로 끝냄 · 다시 엶) 다음 커밋에 함께 넣는다. 커밋은 테드가 요청할 때.
   - npm audit 에서 사라져 **저절로 끝낸** 취약점(`autoClosed`)이 다시 나타나면 다시 연다. **테드가 `--done` 으로 끝낸 항목은 다시 열지 않는다** — 알림 줄에만 「테드가 끝낸 항목이라 다시 열지 않는다」로 보인다.

## 명령

```bash
node scripts/followups.mjs                     # 기한이 된 항목만 확인 (자동 종류 — npm · eslint · 파일)
node scripts/followups.mjs --all               # 열린 항목 모두 확인
node scripts/followups.mjs --list              # 목록 · 다음 기한 · 마지막 결과 (네트워크 없음)
node scripts/followups.mjs --hook              # 훅이 쓰는 짧은 알림 (네트워크 없음)
node scripts/followups.mjs --checked <id> [메모]
node scripts/followups.mjs --snooze <id> <일>
node scripts/followups.mjs --done <id> [메모]
```

결과는 항목마다 지금 상태 → 끝에 **「제안할 것」**(번호 목록) → 다음 기한. 확인하지 못한 항목(네트워크 · npm 오류)은 「확인 못 함」, 일부만 본 항목(예: 고친 판의 공개일을 못 읽음)은 「일부 확인 못 함」으로 남고 — 둘 다 확인 날을 적지 않으므로 — 다음에 다시 본다.

취약점 줄의 「고치는 길」은 `npm audit` 의 `fixAvailable` 을 옮긴 것이다. **npm 은 이 판단에 before 날짜를 보지 않는다** — 고친 판이 before 에 막혔으면 날짜를 옮긴 뒤 `npm audit` 으로 다시 본다.

| `fixAvailable` | 뜻 | 제안 |
|---|---|---|
| `true` | `npm audit fix` 로 고칠 수 있다 | `npm audit fix --legacy-peer-deps` → studio-verify (테드에게 알리고) |
| `{ name, version, isSemVerMajor }` | 그 윗 패키지를 그 판으로 올려야 한다 | 바뀐 점을 읽고 테드에게 묻는다 — 새 메이저면 테드가 정한다. `npm audit fix --force` 는 쓰지 않는다 |
| `false` | 자동 고침 없음 | 권고를 읽고 다른 길(대체 패키지 · `overrides`)을 제안 |

## 종류 (`kind`)

| 종류 | 하는 일 | `check` |
|------|---------|---------|
| `next-latest` | 설치한 판 · npm 최신 · 같은 메이저 최신 → 새 패치·메이저면 제안(올리는 명령에 `--before` 시각) | `packages` |
| `npm-audit` | `npm audit`(개발용 포함) — `package` 가 있으면 그 패키지만(사라지면 저절로 끝냄), 없으면 새 취약점을 `audit-<이름>` 항목으로 더한다. 테드가 끝낸 항목은 다시 열지 않는다 — 저절로 끝낸 것만 다시 연다. 설치 판(package-lock) · 고친 판 · 그 판이 before 에 막혔는지도 | `package?` |
| `npm-before` | `~/.npmrc` before 날짜가 며칠 지났는지 · 막힌 보안 고침(며칠 이후로 옮기면 보이는지) | `maxAgeDays` |
| `npm-outdated` | before 날짜 안의 새 판(범위 안 · 범위 밖 · 새 메이저 · 판 확인 못 함). 올릴 때는 이름을 적은 `npm update <이름…>` — 이름 없이 돌리면 `skip` 한 next 까지 건드린다 | `skip` |
| `eslint-rules` | 정한 규칙의 경고 수 · 지난번보다 늘었는지 · React Compiler 를 켰는지 | `rules`, `baseline` |
| `pin` | 파일에 글자로 적은 판(CDN 주소 등)을 설치한 판(`installed`) 또는 npm 최신(`latest`)과 견준다 | `file`, `pattern`(판을 첫 괄호로), `package`, `against` |
| `claude` | 자동 확인이 없다 — Claude 가 `how` 대로 조사 | — |
| `ask` | 자동 확인이 없다 — 테드에게 `how` 대로 묻는다 | — |

## 항목 더하기 (미룬 일이 생기면)

`.claude/followups.json` 의 `items` 에 하나 더한다. 새 종류가 꼭 필요할 때만 스크립트에 확인 함수를 더하고(`KINDS` · `CHECKS` · 시험), 대부분은 `claude` · `ask` 로 충분하다.

```json
{
  "id": "짧은-영문-id",
  "title": "무엇을 다시 볼지 (한글)",
  "kind": "claude",
  "status": "open",
  "added": "YYYY-MM-DD",
  "after": "YYYY-MM-DD",
  "everyDays": 30,
  "once": true,
  "why": "왜 미뤘는지 · 무엇에 막혔는지 · 확인한 날의 사실",
  "propose": "확인 결과가 나오면 무엇을 제안할지",
  "how": "claude · ask 만 — 어떻게 조사할지 / 무엇을 물을지, 끝나면 --done"
}
```

- `after` = 이날 전에는 묻지 않는다(테드에게 시간을 주는 날). 없으면 더한 날부터 기한.
- `everyDays` = 확인한 뒤 다음 기한까지(없으면 30). `once` = 한 번 처리하면 끝나는 일.
- 끝낸 항목을 손으로 되살릴 때는 `status` 를 `open` 으로 돌리고 `reopened` 를 그날로 적는다(지웠던 id 로 새로 더할 때는 `added` 를 그날로). 그날 전의 확인 날은 기한 계산에서 빠져 바로 기한이 된다(미룸은 그대로 본다).
- `npm-audit` 항목에 `package` 를 주면 id 는 `audit-<package>` (시험이 확인한다).
- `pin` 의 `pattern` 은 지금 파일에서 판을 찾아야 한다(시험이 확인한다) — 주소 모양을 바꾸면 목록도 고친다.
- 고친 뒤 `node node_modules/vitest/vitest.mjs run tests/followups.test.ts` 로 목록 모양을 확인한다.
