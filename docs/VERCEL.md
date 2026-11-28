# Vercel 배포

확인일: 2026-11-28. Vercel 프로젝트 `yakbang`에 프로덕션 배포했다: https://yakbang-hazel.vercel.app (`yakbang.vercel.app`은 다른 사용자의 주소다). 홈·`/auth/callback`·`/api/config`·로그인 필요 응답(401)·없는 API(404)·공통 AI 문제 생성을 배포 주소에서 확인했다. Supabase Redirect URLs에 `https://yakbang-hazel.vercel.app/auth/callback`을 추가했고, 사용자가 배포 주소에서 Google 로그인 후 약방으로 돌아오는 것을 확인했다. 로그인 후 기능(내 약·검색·사진·개인 학습)은 배포 주소에서 따로 확인하지 않았다. GitHub `main` 푸시는 Vercel Git 연동으로 자동 배포된다. Vercel은 Node.js 22 함수 런타임을 거부하므로 24를 쓴다.

## 구조

- `npm run build:vercel` = `npm run build` 후 `scripts/build-vercel.mjs` 실행. Vercel Build Output API(v3) 형식으로 `.vercel/output`을 만든다.
  - `static/`: Vite 빌드 결과(`dist/`).
  - `functions/api.func/`: 모든 `/api/*` 요청을 처리하는 Node.js 24 함수 하나. `server/vercel-entry.ts`를 esbuild로 한 파일(`index.mjs`)에 묶는다. 최대 실행 시간 150초.
  - `config.json`: `/api/*` → 함수, 정적 파일, 그 밖의 경로(`/auth/callback` 포함) → `index.html`.
- 함수와 Vite 개발 서버는 같은 미들웨어(`createQuizMiddleware`, `createYakbangMiddleware`)를 쓴다. 공용 진입점은 `server/api-handler.ts`다. 요청 본문 크기 제한을 그대로 지키도록 Vercel 본문 자동 파싱(`shouldAddHelpers`)은 껐다.
- `vercel.json`은 프레임워크 자동 감지를 끄고 `npm ci` → `npm run build:vercel`을 실행하게 한다.

## Vercel 프로젝트 설정

1. GitHub `YakBang` 저장소를 Vercel 프로젝트로 가져온다. Root Directory는 저장소 루트다.
2. Environment Variables에 다음을 넣는다. 값은 저장소에 두지 않는다.
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `MFDS_API_KEY`, `GOOGLE_VISION_API_KEY`, `GEMINI_API_KEY`
   - 선택: `GEMINI_QUIZ_MODEL`
3. Supabase Authentication → URL Configuration → Redirect URLs에 `https://<배포주소>/auth/callback`을 추가한다. 기존 Site URL은 바꾸지 않는다.

## 서버리스에서 달라지는 점

- AI 문제 캐시와 분당 요청 제한은 함수 인스턴스 메모리에 있다. 콜드 스타트마다 초기화되고 인스턴스끼리 공유하지 않는다. 그래서 첫 문제 준비(생성+검수)가 로컬보다 자주 다시 일어날 수 있고, 요청 제한도 인스턴스별로 적용된다.
- 사진 요청은 최대 약 4.1MB다. Vercel 요청 본문 한도(4.5MB) 안이다.
- 공개 주소에서는 Google 로그인한 누구나 Gemini·Vision 호출을 일으킬 수 있다. 각 API 콘솔의 사용량·요금 한도를 확인한다.

## 로컬 확인 방법

```sh
npm run build:vercel
```

`.vercel/output`이 생기면 위 구조대로 정적 파일과 함수가 들어 있는지 본다. `.vercel/`은 Git에 올리지 않는다.
