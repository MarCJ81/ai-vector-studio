# 원탭 벡터 스튜디오 (One-Tap Vector Studio)

AI(ChatGPT·미드저니·파이어플라이 등)로 만든 **로고·일러스트·아이콘 PNG/JPG**를
**인쇄용 초정밀 벡터**로 바꾸는 정적 웹앱입니다.

- 배경 자동 투명화 → 색상 양자화 → 잡티 제거 → 서브픽셀 윤곽 → 베지어 피팅 → 용량 최적화
- 내보내기 4종: **SVG · EPS(PostScript Level 2) · AI(PDF 호환) · PDF 1.4**
- **엔진 두 가지** — ⚡ **VTracer WASM**(브라우저 안, 즉시) · 🧠 **Unlimited-SVG AI**(GPU 서버, 레이어 추론). AI 모드를 쓰지 않으면 이미지는 브라우저 밖으로 나가지 않습니다.
- 빌드 도구 없음. 정적 파일만으로 동작합니다.

```
python3 -m http.server 8000     # 이 폴더에서
# → http://127.0.0.1:8000/
```

---

## 1. 왜 만들었나

AI가 만든 로고는 대부분 1024×1024 PNG입니다. 명함(300dpi)에 쓰려면 3,000px 이상이 필요하고,
현수막은 그보다 더 큽니다. 확대하면 계단이 보이고, 인쇄소는 벡터(EPS·AI)를 요구합니다.

이 앱은 **픽셀을 버리고 수학으로 다시 그립니다**. 결과는 확대해도 깨지지 않고,
용량은 원본 PNG의 수십 분의 일입니다.

| 항목 | 예시 (400×400 3색 엠블럼) |
|---|---|
| 생성된 앵커 노드 | 120개 (원본 윤곽 점 25,000개 → 99.5% 감소) |
| SVG 용량 | 약 3.9 KB |
| EPS / PDF | 약 5.2 KB / 4.6 KB |
| 원본 대비 시각 오차 | 평균 2.1/255 (픽셀당) |

---

## 2. 파이프라인

V2 부터는 **VTracer 네이티브 색 클러스터링**을 그대로 씁니다. 색을 16색으로 깎지
않으므로 그라데이션·작은 글씨·가는 선이 살아납니다. 엔진은 GitHub에서 가장 평판이 높은
오픈소스 벡터화 엔진 **VTracer**(visioncortex, ★7.6k, MIT OR Apache-2.0)의 WebAssembly
빌드이고, 바이너리는 저장소에 인라인되어 외부 요청이 없습니다.

**일러스트 모드 (풀컬러 · native)**

```
이미지 → 배경 플러드필(가장자리/모서리) — 선택
       → 잡음 제거 (경계보존 양방향 필터, 0~3px)
       → 투명부를 배경색으로 합성
       → VTracer: 풀컬러 클러스터링(colorPrecision 2~8, 색 단계 0~64)
                  → 계층 추적 → 3차 베지어
       → 배경 패스 제거 · 작은 조각 정리
       → 레이어 모델 → SVG / EPS / PDF·AI
```

**로고 모드 (팔레트 · palette)** — False-color 로고의 AA 잡색을 없애 잉크처럼 깔끔하게.

```
이미지 → 배경 플러드필 → 팔레트: Median-Cut → K-means → AA 혼합색 정리
       → 잡티 흡수 → 2×~8× 슈퍼샘플 → 팔레트 스냅
       → VTracer: 윤곽 추적 → 3차 베지어 → 레이어 모델
```

**픽셀 모드** — VTracer `mode=pixel`. 픽셀 격자를 직각 경로로 그대로 딴다. 픽셀아트용.
**흑백 모드** — VTracer `clustering=bw` + 적응 임계. 도장·스캔·연필 드로잉용.

**자체 엔진 (폴백)** — VTracer WASM 이 없거나(구형 브라우저) 로드에 실패하면 자동으로
씁니다. 서브픽셀 등고선을 직접 피팅하는 원래 파이프라인입니다.

```
이미지 ─┬─ 배경 플러드필(가장자리/모서리) ─┐
        ├─ 팔레트: Median-Cut → K-means ────┤
        └─ 잡티 흡수(minArea) ──────────────┤
                                            ▼
                안티에일리어싱 혼합비 → 서브픽셀 멤버십 필드
                                            ▼
                Marching Squares 등고선 → 폐곡선 링크
                                            ▼
                Douglas–Peucker 단순화 → 코너 감지 → 3차 베지어 피팅
                                            ▼
                좌표 반올림 → 색상별 패스 병합 → SVG / EPS / PDF
```

### 2-0-1. V2 에서 달라진 점

| 항목 | V1 (16색 팔레트) | V2 (기본 = 풀컬러) |
|---|---|---|
| 복잡한 일러스트·UI 스크린샷 | 16색으로 깎여 글씨·선이 뭉개짐 | 색 1,500~2,000개 그대로, 글씨·선 보존 |
| 그라데이션 | 색 띠 | 색 단계(기본 8)로 부드럽게 |
| 작은 로고·워드마크 | 팔레트 스냅으로 깔끔 | **로고 모드**로 동일하게 유지 |
| 픽셀아트 | 곡선으로 뭉개짐 | **픽셀 모드**로 격자 그대로 |
| 엔진 옵션 | 앱 자체 전처리 | VTracer 네이티브(색 정밀도·색 단계·잡티·코너·선 길이·경로 모양) |

실측(같은 원본을 다시 래스터화해 픽셀 비교):

| 원본 | 엔진 | 평균 오차(0~255) | 큰 오차 픽셀 | SVG |
|---|---|---|---|---|
| 사용자 제보 스크린샷 505px | V1 16색 | 51.5 | 20.0 % | 707 KB |
| 사용자 제보 스크린샷 505px | **V2 일러스트** | **14.3** | **3.0 %** | 1.1 MB |
| 복잡한 카드 일러스트 900px | 로고(팔레트 6색) | 12.5 | 1.1 % | 513 KB |
| 복잡한 카드 일러스트 900px | **V2 일러스트** | **6.0** | **0.2 %** | 2.1 MB |

잡음 자동 정리 — 5bit 색이 600가지를 넘는 JPEG·사진은 잡티 필터를 1px로 자동 올려
SVG 폭발(수 MB)을 막습니다. 화면에는 `잡티 필터 1 px(자동)`으로 표시됩니다.
글씨·가는 선이 많은 도면은 잡티 0(원본 그대로)이 가장 정확하고, 대신 파일이 커집니다.

### 2-0. 왜 VTracer 인가

| 엔진 | 별 | 라이선스 | 브라우저 실행 | 이 앱에서의 역할 |
|---|---|---|---|---|
| **visioncortex/vtracer** | 7.5k | MIT OR Apache-2.0 | WASM (668KB) | 채택 — 윤곽·곡선 추적 |
| jankovicsandras/imagetracerjs | 1.55k | Unlicense | JS | 미채택 — 작은 글자에서 계단이 남음 |
| potrace (원본 SourceForge / kilobtye JS 포팅) | 347 (포팅) | GPL-2.0 | WASM/JS | 미채택 — GPL, 흑백 전용이라 다색은 후처리 필요 |

작은 로고(90×41px) 실측 — 같은 원본을 다시 래스터화해 비교:

| 설정 | RMSE (0~255) | SSIM | SVG |
|---|---|---|---|
| 예전 기본값 (잡티 28px² · 단순화 3.0) | 43.4 | 0.755 | 1.1 KB |
| 자체 엔진 (자동 8× 슈퍼샘플) | 27.7 | 0.912 | 2.4 KB |
| **VTracer 정밀 엔진** | **14.2** | **0.968** | 3.2 KB |

### 2-0-2. 프리셋

| 프리셋 | 전략 | 주요 값 | 쓰는 곳 |
|---|---|---|---|
| 일러스트 (기본) | 풀컬러 | 색 정밀도 8 · 색 단계 8 · 잡음 0.8 | AI 일러스트·UI 스크린샷·복잡한 그림 |
| 로고 | 팔레트 | 6색 · 잡티 1 · 단순화 0.5 | 로고·아이콘·워드마크 |
| 픽셀 | 풀컬러 | mode=pixel · 단순화 0 | 픽셀아트·아이콘 |
| 흑백 | bw | 적응 임계 · 단순화 0.5 | 도장·스캔·연필화 |

작은 로고는 자동으로 2~8배 슈퍼샘플링합니다 (96px 이하 8×, 200px 이하 4×, 480px 이하 3×).

### 2-1. 전처리 (로고 모드 · 자체 엔진 폴백)

- **배경 투명화** — 가장자리(또는 네 모서리)에서 시작하는 플러드필. 시작 픽셀 색과의 거리만
  비교하므로, 로고 **안쪽**의 같은 색은 지우지 않습니다.
- **색상 양자화** — Median-Cut 으로 색 공간을 분할하고 K-means 로 중심을 정제합니다.
  - 점유율이 낮은 색은 분할 대상에서 제외 (`minSize`) → AA 잡색이 팔레트를 먹지 않음
  - **작은 강조색 구출**(`recoverColors`) — 로고의 빨간 점처럼 2% 정도의 색도 살려냅니다
  - **AA 혼합색 정리**(`pruneBlends`) — 두 색 사이(선분 위)에 놓인 저점유 색은 경계가 번진
    색으로 보고 가까운 쪽으로 합칩니다. 진짜 색은 선분 위에 없으므로 살아남습니다
- **잡티 제거** — 4-연결 성분 라벨링 후 `minArea` 미만 성분을 주변 다수 색에 흡수.
  삭제가 아니라 흡수라서 경계가 깨지지 않습니다.

### 2-2. 서브픽셀 윤곽

안티에일리어싱된 경계 픽셀은 두 색의 혼합입니다. 가장 가까운 두 팔레트 색까지의 거리 비율로
**커버리지(0~1)** 를 구하고, 그 값을 필드로 삼아 Marching Squares 로 0.5 등고선을 뽑습니다.
보간이 픽셀 격자 사이를 지나가므로 윤곽이 픽셀보다 정밀합니다.

배경을 지운 뒤에는 **알파 디컨타미네이션**을 합니다. 경계 픽셀을 `C = tF + (1-t)B` 로 보고
`t = (C-B)·(F-B)/|F-B|²` 를 알파에 반영해, 회색 테두리가 아니라 반투명 경계가 되게 합니다.

### 2-3. 곡선

- **Douglas–Peucker** 로 점을 줄이고 (슬라이더 0.2~3.0px)
- 꺾임각이 임계(기본 72°)보다 큰 점을 **코너**로 분리한 뒤
- 구간마다 **Schneider 최소제곱 3차 베지어** 피팅 (재매개변수화 + 오차 기반 분할)
- 한 직선 위의 점들은 `L` 하나로 (베지어 7개 숫자 → 2개)
- 좌표는 1~3자리로 반올림, 같은 색 패스는 하나의 `<path>` 로 병합

---

### 2-4. Unlimited-SVG AI 모드 (선택)

VTracer는 픽셀 윤곽을 따라 그립니다. **Unlimited-SVG**는 이미지를 보고 **레이어 구조를 다시 그립니다** —
글자·도형을 의미 단위로 나누고 곡선을 사람이 그린 것처럼 만듭니다. Baidu가 2026-12-01 공개한
3B MoE 모델(토큰당 0.5B 활성, **MIT**)로, 2048×2048 이미지를 1024 비전 토큰으로 압축해
최대 30,000 토큰의 SVG를 만듭니다.

가중치가 **6.67GB BF16**이라 브라우저에 올릴 수 없습니다. 두 가지 길만 지원합니다.

| 연결 | 준비물 | 특징 |
|---|---|---|
| **HF Space** (기본) | 없음 | 공식 데모(ZeroGPU). 로그인 없이 쓰면 하루 2분 안팎, 긴 SVG는 GPU 테이크를 넘기면 자동으로 이어 그립니다 |
| **내 PC · Colab** | 12GB+ GPU | vLLM(OpenAI 호환). 무료 Colab T4로 가능. 내 데이터가 내 서버에만 남음 |

#### 서버 띄우기 (모델 카드 레시피)

```bash
uv venv .venv-svg-vllm --python 3.12
uv pip install --python .venv-svg-vllm/bin/python \
  vllm==0.33.0 torch==2.14.0 nvidia-cudnn-cu13==9.24.0.43 \
  openai==3.60.0 pillow==13.0.0
# vLLM의 DeepSeek-OCR 프로세서를 2048·무크롭으로 (모델이 학습한 입력과 같게)
.venv-svg-vllm/bin/python - <<'PY'
import re, sysconfig
from pathlib import Path
p = Path(sysconfig.get_path("purelib")) / "vllm/transformers_utils/processors/deepseek_ocr.py"
s = p.read_text(encoding="utf-8")
for name, value in {"BASE_SIZE": 2048, "IMAGE_SIZE": 2048, "CROP_MODE": False}.items():
    s, n = re.subn(rf"^{name} = .+$", f"{name} = {value}", s, flags=re.M)
    if n != 1:
        raise SystemExit(f"Cannot configure {name}")
p.write_text(s, encoding="utf-8")
PY
VLLM_CUDNN_LIB="$PWD/.venv-svg-vllm/lib/python3.12/site-packages/nvidia/cudnn/lib"
LD_LIBRARY_PATH="$VLLM_CUDNN_LIB${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" \
CUDA_VISIBLE_DEVICES=0 VLLM_USE_V2_MODEL_RUNNER=0 TRITON_ALLOW_NON_CONSTEXPR_GLOBALS=1 \
.venv-svg-vllm/bin/vllm serve baidu/Unlimited-SVG \
  --served-model-name Unlimited-SVG --trust-remote-code \
  --no-enable-prefix-caching --mm-processor-cache-gb 0 \
  --limit-mm-per-prompt '{"image":1}' --max-model-len 32768 --max-num-seqs 1 \
  --gpu-memory-utilization 0.8 \
  --compilation-config '{"cudagraph_mode":"FULL_DECODE_ONLY","cudagraph_capture_sizes":[1,2,4,8]}' \
  --host 127.0.0.1 --port 10000 \
  --allowed-origins '["https://marcj81.github.io"]'
```

**CORS 주의** — vLLM 0.32부터 브라우저 허용 출처 기본값이 닫혔습니다. `--allowed-origins`에
이 페이지의 출처를 넣지 않으면 `curl`은 되는데 브라우저만 실패합니다. 로컬에서 열어 볼 때는
`http://127.0.0.1:8000`도 추가하세요. `["*"]`는 어떤 사이트든 내 GPU를 쓸 수 있게 하므로 권하지 않습니다.

**사설망 보호(PNA)** — Chrome은 https 페이지(`https://marcj81.github.io/...`)가 `http://127.0.0.1:10000`을
직접 부르는 것을 막습니다(`Permission was denied ... loopback address space`). 이때는 ① cloudflared https
주소를 쓰거나 ② 이 앱을 로컬(`http://127.0.0.1:8000`)에서 열어 쓰세요. CORS와 별개인 브라우저 보안이라
서버 헤더만으로는 풀리지 않습니다.

밖에서 쓰려면 터널을 열고 그 https 주소를 서버 주소에 넣습니다.

```bash
cloudflared tunnel --url http://127.0.0.1:10000
```

#### 이 앱이 보내는 요청

- `GET /v1/models` — 연결 테스트(모델 이름 확인)
- `POST /v1/chat/completions` — OpenAI 호환 멀티모달. `image_url`에 data URL, 텍스트는 `<image> SVG:`
- 없으면 `POST /vectorize` 로 폴백 — `{image, prompt, temperature, max_tokens}` → `{svg}` 또는 SVG 문자열

이미지는 모델이 학습한 형식에 맞춰 보냅니다: **투명은 흰색에 합성 → 비율 유지 2048 리사이즈 →
회색(127,127,127) 2048×2048 가운데 정렬**. 돌아온 SVG에서 전체를 덮는 회색 사각형(입력 패딩)은
지우고 내용 경계로 `viewBox`를 자릅니다. 그 뒤 기존 뷰어·레이어·`optimize.js`·EPS/PDF 파이프라인에
그대로 넣습니다.

#### Temperature

| 값 | 용도 |
|---|---|
| **0.1** (기본) | 로고·도면·차트·글자 — 직선과 좌표가 정확 |
| **0.6** | 사진·일러스트 — 반복 루프를 피하고 스트로크가 자연스러움 |

#### AI 결과가 VTracer와 다른 점

- 레이어가 **면적 순으로 병합**되며, 글자·그라데이션·스트로크는 SVG에는 남지만
  EPS/PDF는 면색 도형만 담을 수 있습니다. 그때 화면이 "EPS·PDF는 도형만 담습니다"라고 알려 줍니다.
- 생성 자체가 10초~3분 걸립니다. 진행 글자 수와 경과 시간을 보여 주고, **중지**할 수 있습니다.
- 실패하면 원인(CORS·키·대기열·시간 초과·빈 응답)과 함께 **⚡ VTracer로 즉시 변환** 버튼을 보여 줍니다.

---

## 3. 내보내기 포맷

| 포맷 | 내용 | 쓰는 곳 |
|---|---|---|
| **SVG** | `viewBox` 정리, 색상별 `<g>`, `fill-rule="evenodd"`, 외부 참조 0 | 웹·피그마·일러스트레이터·레이저 커터 |
| **EPS** | `%!PS-Adobe-3.0 EPSF-3.0`, `%%BoundingBox`, `moveto/lineto/curveto/closepath/eofill` | 인쇄소 표준 |
| **AI** | PDF 1.4 벡터 스트림을 `.ai` 확장자로 저장 | Adobe Illustrator |
| **PDF** | PDF 1.4, 1페이지, 순수 벡터 | 시안·교정 공유 |

> **AI 파일 안내** — `.ai` 는 별도 전용 바이너리가 아니라, Illustrator 가 읽는 **PDF 호환 벡터
> 스트림**입니다. 열면 일반 벡터 오브젝트로 인식되고, 편집·저장도 그대로 됩니다.

EPS/PDF 의 CMYK 는 **프로파일 없는 단순 변환**(`K = 1 - max(R,G,B)`)입니다. 최종 인쇄 색은
인쇄소 RIP 에서 한 번 더 맞추세요. RNA(화면) 확인용으로는 RGB 그대로 쓰는 편이 정확합니다.

---

## 4. 파일 구조

```
ai-vector-studio/
├── index.html          화면 (변환 / 인쇄 가이드)
├── tokens.css          design-ref-engine 의 cream-editorial 토큰 (생성물)
├── styles.css          앱 스타일
├── core.js             변환 엔진 (UMD: 브라우저 window.VectorCore / node require)
├── precision.js        변환 엔진 (VTracer WASM · 풀컬러/팔레트/픽셀/흑백)
├── engine/             VTracer 글루 + wasm base64 (외부 요청 없음, MIT/Apache-2.0)
├── svg-import.js       AI가 뽑은 SVG → 레이어(result) 어댑터 · 회색 패딩 제거 · 경로 정규화
├── ai-engine.js        Unlimited-SVG 클라이언트 (vLLM OpenAI 호환 · HF Space · 스트리밍)
├── samples.js          내장 샘플 4종 (코드로 그린 래스터, 90×41 미니 로고 포함)
├── tools/              engine/ 재생성 스크립트 + mock-unlimited-svg.py (테스트용 목 서버)
├── app.js              UI 배선·비교 뷰·내보내기
├── assets/fonts/       IBM Plex Sans KR (로컬)
├── favicon.svg
├── privacy.html
├── robots.txt · sitemap.xml · .nojekyll
├── test.js             엔진 단위 테스트 (node, DOM 없음)
└── uitest.py           실제 브라우저 검증 (Playwright)
```

`tokens.css` 는 `packages/design-ref-engine.js` 에서 그대로 뽑았습니다.

```bash
node -e "const D=require('./packages/design-ref-engine.js');console.log(D.toCSS('cream-editorial'))" > tokens.css
```

---

## 5. 테스트

```bash
# 엔진 (알고리즘·포맷·용량·보안·AI 어댑터) — 약 2초
node test.js

# 실제 브라우저 (1440×900 / 390×844) — AI 모드는 목 vLLM을 자동으로 띄운다
LD_LIBRARY_PATH=/workspace/scratch/chromelibs:/workspace/scratch/calc/libs \
  python3 uitest.py

# GPU 없이 AI 모드 손으로 확인하기
python3 tools/mock-unlimited-svg.py --port 8899
# → 앱 AI 설정에 http://127.0.0.1:8899 · 모델 Unlimited-SVG
```

`test.js` 는 다음을 확인합니다.

- 팔레트: 3색 분리, k-means 오차 감소, 작은 강조색 보존
- 배경: 모서리 투명 · 내부 보존 · 안쪽 흰색 보존 · `mode=none` 무변경
- 잡티: 작은 섬 흡수 · 큰 면 유지
- 등고선: 폐곡선 · 픽셀 경계 좌표 · 면적(사각형 36, 원 πr²)
- 단순화: 점 감소 · 끝점 유지 · ε 준수
- 피팅: 원호는 전부 `C`, 사각형 코너는 `L`, 시작점 반환
- SVG: XML 구조 · viewBox · 외부 참조 0 · 소수점 자릿수
- EPS: 헤더 · BoundingBox · 연산자 · gsave/grestore · 7bit ASCII
- PDF: xref 오프셋 · 스트림 Length · 연산자 · MediaBox · CMYK
- 용량: 512px 2색 로고 SVG < 12KB, 앵커 < 250
- 경계: 단색 · 완전 투명 · 1×1 · 0크기 · 투명 PNG
- 보안: 민감정보 0건 · 실키 패턴 0건 · 문서화된 AI 주소 외 외부 URL 0건 · `fetch`는 `ai-engine.js`에만
- AI 어댑터: H/V/S/Q/T/A 정규화 · 그룹 변환 좌표 · 회색 패딩 제거·경계 자르기 · fill-rule · 스크립트 제거
- AI 클라이언트: 프롬프트 `<image> SVG:` · SSE 조립·진행 콜백 · 429/401/404 분기 · `/vectorize` 폴백

`uitest.py` 는 실제 크롬에서 다음을 확인합니다.

- 콘솔 에러 0 · 외부 요청 0 · 가로 넘침 0 (데스크톱/모바일)
- 샘플 3종 변환 → 노드·패스·용량 통계
- 풀컬러 복원력: 같은 그림에서 일러스트(풀컬러)가 16색보다 정확한지 픽셀 비교
- PNG 업로드 → 변환 → 슬라이더 조절 시 노드·용량 감소
- 100%/200%/400% 확대 비교 · 겹쳐보기 · 경로(노드) 보기
- **SVG 를 실제로 래스터화해 원본과 픽셀 비교** (평균 오차 기준)
- SVG/EPS/AI/PDF 다운로드 → 파일 헤더·구조·pypdf 파싱 검증
- **AI 모드** — 연결 테스트 → 변환 → 레이어 3개 추출 → SVG/EPS/PDF 다운로드 → 글자 포함 원본 유지 → 중지 → 오류 후 원클릭 폴백 → HF Space 이어 그리기(2테이크)
- C안 토큰(캔버스 #06070B · 글래스 .05/.11 · 바이올렛/민트 · 축소 투명도 폴백) · 모바일 레이아웃 · 라이트 모드 · 가이드 화면

---

## 6. 성능

| 입력 | 설정 | 시간 |
|---|---|---|
| 400×400 | 3색 · 기본 | 약 190 ms |
| 512×512 | 2색 · 기본 | 약 90 ms |
| 900×900 | 8색 · 기본 | 약 300 ms |
| 1200×1200 | 6색 · 기본 | 약 300 ms (maxSide 축소 포함) |
| 90×41 | 6색 · 정밀 (8× 슈퍼샘플 + VTracer) | 약 130 ms |
| 900×900 | 풀컬러 · 일러스트 기본 | 약 1.0 s |
| 1129×1240 | 풀컬러 · 일러스트 기본 (JPEG) | 약 3.8 s |

작업 해상도는 기본 1200px 로 줄여서 처리합니다(원본 비율 유지, viewBox 로 확대).
`maxSide` 를 1600 까지 올리면 더 정밀하지만 느려집니다.

---

## 7. 한계

- **사진**은 벡터화해도 사진처럼 보이지 않습니다. 색면 일러스트로 바뀝니다.
- **그라데이션**은 색 단계로 근사하므로 띠가 보일 수 있습니다.
- **아주 작은 글자** — 정밀 엔진은 90×41px 로고의 글자도 읽히게 살립니다. 다만 6px 이하 획은 원본에 정보가 없으므로 편집 프로그램에서 다시 입력하는 편이 좋습니다.
- **반투명 그림자**는 불투명 색면이 됩니다.
- CMYK 변환은 근사치입니다.
- **AI 모드**는 서버가 필요합니다. HF Space는 로그인 없이 쓰면 하루 2분 안팎이라 큰 이미지는 중간에 끊길 수 있습니다.
- AI가 돌려준 SVG에 그라데이션·글자·스트로크가 있으면 **SVG는 원본 구조 그대로** 씁니다. EPS/PDF는 면색 도형만 담을 수 있어 그 사실을 화면에 표시합니다.

---

## 8. 브라우저 지원

Canvas 2D + ES5 문법 + `Map`/`Uint8ClampedArray` + WebAssembly(정밀 엔진).
WebAssembly 가 없으면 자체 엔진으로 자동 폴백합니다. Chrome·Edge·Safari·Firefox 최신 버전.
`localStorage` 를 못 쓰는 환경(사생활 보호 모드)에서도 동작합니다(설정 저장만 생략).

---

## 9. 디자인 시스템 — C안 Dark Glass Studio

화면의 기본값은 **다크 글래스**입니다. 라이트 모드는 헤더의 해·달 버튼으로 켜는 선택 옵션이며,
선택은 `localStorage`(`ovs.theme`)에 남습니다.

| 토큰 | 값 | 쓰는 곳 |
|---|---|---|
| `--pm-canvas` | `#06070B` | 화면 바닥 |
| `--pm-glass` | `rgba(255,255,255,.05)` | 카드·패널 바탕 |
| `--pm-edge` | `rgba(255,255,255,.11)` | 카드 1px 보더 |
| `--pm-violet` | `#8B5CF6` | 상태·액션(활성 탭, 선택 칩, 경로) |
| `--pm-teal` | `#34E0C8` | 성공·수치(완료 상태, 노드 감소, 섹션 번호) |
| `--pm-opaque` | `#14151B` | 투명도 줄이기 폴백 |

- 글로우는 화면당 2~3개(상단 바이올렛, 우상단 민트, 하단 핑크)만 두고, 카드마다 넣지 않습니다.
- blur는 상단 바·패널 태그·토스트 같은 **짧은 크롬**에만 씁니다. 긴 목록·표는 불투명 배경입니다.
- `prefers-reduced-transparency: reduce` 또는 `data-transparency="reduce"`에서 유리면은 `#14151B`로,
  `backdrop-filter`는 해제됩니다. `prefers-reduced-motion: reduce`에서는 진행 바 애니메이션이 멈춥니다.
- 원본/벡터 비교 캔버스는 **투명 체커보드**가 기본이고, `흰 배경` 토글은 인쇄 확인용 흰 시트로 바뀝니다.
- 폰트는 로컬 woff2(PlexKR)만 사용하고 아이콘은 인라인 SVG입니다. 외부 요청은 0건입니다.

