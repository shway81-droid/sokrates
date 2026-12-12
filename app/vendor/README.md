# vendor — 밖에서 가져온 코드

## anthropic-sdk-1.13.0.js
웹앱(core/llm.js)이 Claude를 부를 때 쓰는 공식 SDK입니다. 예전에는 실행할 때마다 jsdelivr에서 받았지만,
그 서버가 바뀌거나 학교망이 막으면 API 키가 위험하거나 앱이 멈출 수 있어 저장소에 넣었습니다.

- 출처: npm 공식 저장소 `@anthropic-ai/sdk@1.13.0` (의존: `@opentelemetry/api@1.10.0`, `standardwebhooks@1.4.2`)
- 만든 방법 (2026-12-12):
  ```bash
  npm install --ignore-scripts @anthropic-ai/sdk@1.13.0 esbuild@0.28.2
  echo 'export { default, Anthropic } from "@anthropic-ai/sdk";' > entry.mjs
  npx esbuild entry.mjs --bundle --format=esm --platform=browser --target=es2020 --minify --legal-comments=eof --outfile=anthropic-sdk.js
  ```
  그 뒤 파일 맨 위에 설명 세 줄을 붙였습니다. 밖의 주소를 불러오는 import는 하나도 없습니다.
- sha256: `75afc4b17ff0f9d6359c61cd268604a0eb134215460ad0c37a2db62200e2e74f`
- 라이선스: LICENSES.txt
- 버전을 올릴 때: 위 명령을 새 버전으로 다시 돌리고, 파일 이름·core/llm.js의 SDK_URL·이 문서를 함께 바꿉니다.
