# StanbyME TED Daily Study

LG StanbyME(webOS 6.0) 전용 **한/영 동시 자막 TED 강연 학습 앱**입니다.

- **엄격한 한/영 검증 수집**: 매일 자동 배치(GitHub Actions, 07:00 KST)로 영어(`en`)와 한국어(`ko`) 공식 스크립트가 **모두 존재하는 강연만** 선별해 `data/catalog.json`과 `data/transcripts/*.json`에 동기화합니다.
- **네이티브 HTML5 `<video>` 학습 스튜디오**: TED 공식 MP4 스트림을 직접 재생하여 배속(`0.75x~1.5x`), 문장 클릭 이동, 한 문장 반복, A-B 구간 반복을 지연 없이 지원합니다.
- **섀도잉 모드**: 문장이 끝날 때마다 자동 일시정지 + 따라 말하기 카운트다운 바(`1.0x / 1.3x / 1.7x`) 후 다음 문장으로 자동 진행합니다.
- **AI 요약 지원**: `POST /api/summary` (`GEMINI_API_KEY` 환경변수 설정 시 Gemini 2.0 Flash 실시간 한국어 요약, 미설정 시 핵심 문장·포인트 기반 구조화 요약 자동 폴백).
- **단어장 · 북마크 · 복습 퀴즈**: 스크립트 내 영단어 터치 저장(TTS 발음 듣기), 문장 별표 북마크, 빈칸 채우기 퀴즈(`localStorage` 저장).
- **StanbyME 최적화**: 60/40 가로 분할 학습 화면, 세로 모드 대응, 리모컨 `Back(461)` / `STANBYME_EXIT` 브리지 지원.

## 배포 안내

- `functions/` 폴더를 포함하므로 Cloudflare **Pages**로 배포합니다.
- Framework preset: `None`, Build command: 비워두기, Output directory: `/`
- 선택 사항: Cloudflare Pages 환경변수에 `GEMINI_API_KEY`를 등록하면 AI 심층 요약이 실시간 Gemini 요약으로 업그레이드됩니다.
