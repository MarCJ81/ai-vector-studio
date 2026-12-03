# 서드파티 고지

## VTracer (visioncortex)
- 원본: https://github.com/visioncortex/vtracer
- npm: @visioncortex/vtracer 1.0.0-alpha.4 (WebAssembly 빌드)
- 라이선스: **MIT OR Apache-2.0**
- 사용 위치: `engine/vtracer-engine.js` (wasm-bindgen 글루, 로더만 수정),
  `engine/vtracer-data.js` (wasm 바이너리 base64 인라인)
- 저작권: Copyright (c) VisionCortex contributors

MIT 라이선스 전문은 https://opensource.org/licenses/MIT ,
Apache-2.0 전문은 https://www.apache.org/licenses/LICENSE-2.0 를 참고하세요.

이 앱은 위 엔진을 브라우저 안에서만 실행하며, 이미지나 결과를 외부로 전송하지 않습니다.

## Unlimited-SVG (Baidu)
- 원본: https://github.com/baidu/Unlimited-SVG
- 모델: https://huggingface.co/baidu/Unlimited-SVG
- 공식 데모: https://huggingface.co/spaces/baidu/Unlimited-SVG
- 라이선스: **MIT License**
- 저작권: Copyright (c) Baidu, Inc.
- 사용 위치: 이 저장소에는 모델 가중치나 코드가 포함되어 있지 않습니다. `ai-engine.js`가
  사용자가 직접 띄운 vLLM(OpenAI 호환) 서버 또는 공식 Hugging Face Space를 호출하는
  클라이언트 역할만 합니다. 이미지→SVG 추론은 전적으로 그 서버에서 실행됩니다.

이 앱의 AI 모드는 사용자가 지정한 서버(내 PC·Colab) 또는 공식 HF Space로 이미지를
보냅니다. VTracer 모드는 브라우저 밖으로 아무것도 보내지 않습니다. 자세한 내용은
`privacy.html`을 보세요.

MIT 라이선스 전문은 https://opensource.org/licenses/MIT 를 참고하세요.
