# 현황판 자동 갱신 설정 (GitHub Pages)

## 구조
1. **GitHub Actions**가 30분마다 `scripts/collect.mjs`를 실행 → 구글 뉴스 RSS에서 보도를 모아 `auto.json` 갱신·커밋
2. **현황판(HTML)**은 열려 있는 동안 1분마다 `data.json`(직접 관리) + `auto.json`(자동 수집)을 읽어, 바뀐 내용을 새로고침 없이 반영
   - 새 사고는 `NEW`, 자동 수집분은 `자동` 표시(검수 전 정보)
   - 같은 기관이 `data.json`에 있으면 그 값을 우선하고 자동 수집분은 숨김

## 올릴 파일 (저장소 기준)
| 파일 | 위치 |
|---|---|
| dashboard.html (현재 `claude_videcoding_test1.html`) | `projects/web_projects/Videcoding/` |
| data.json, auto.json | 같은 폴더 |
| scripts/collect.mjs | 저장소 루트 `scripts/` |
| .github/workflows/collect.yml | 저장소 루트 `.github/workflows/` |

`collect.yml`의 `OUT`·`git add` 경로(`projects/web_projects/Videcoding/auto.json`)가 HTML 폴더와 다르면 맞춰 주세요.

## 켜는 방법
1. 저장소 **Settings → Actions → General → Workflow permissions** 에서 *Read and write permissions* 선택
2. **Actions 탭 → collect-incidents → Run workflow** 로 한 번 수동 실행해 결과(`auto.json` 커밋)를 확인
3. (선택) **Settings → Secrets → Actions** 에 `ANTHROPIC_API_KEY` 를 넣으면 Claude 가 제목에서 기관·규모·유형을 더 정확히 추출. 없으면 규칙 방식으로 동작

## 알아둘 점
- 수집은 보도 **제목**만 사용합니다. 제목에 규모가 없으면 `규모 미공개`, 소재지를 모르면 `미상`(지도에는 표시 안 함)
- 규칙 방식은 오탐·누락이 있을 수 있어 `자동` 표시를 붙였습니다. 중요한 사례는 확인 후 `data.json`에 직접 넣으면 그 값이 우선합니다
- GitHub 예약 실행은 수 분~수십 분 늦을 수 있고, 저장소 활동이 60일 없으면 예약이 멈춥니다(Actions 탭에서 재활성화)
- 구글 뉴스 RSS 이용 약관과 각 언론사 저작권을 확인하세요. 이 도구는 제목에서 사실(기관·규모)만 뽑고 출처 링크를 남깁니다
