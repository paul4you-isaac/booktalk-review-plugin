# 북토크 서평

책을 확인하고 한국어로 한 번에 한 질문씩 대화합니다. 확정한 서평을 복사하고 편집할 수 있으며, 같은 원고로 전체 낭독 MP3와 카드뉴스 10장을 만들 수 있습니다.

이 플러그인은 [BookTalk v0.3.0](https://github.com/paul4you-isaac/booktalk-codex/tree/v0.3.0)의 서점 브리핑, 별도 브라우저, EPUB 검색, 낭독과 카드 렌더러를 바탕으로 만들었습니다. ChatGPT에서 책 확인부터 결과물 제작까지 이어서 진행하는 스킬과 브라우저에서 확인한 책 정보를 복사하는 기능을 추가했습니다.

## 설치

### 데스크톱 앱

비공개 저장소에 읽기 권한이 있는 GitHub 계정으로 복제합니다. 복제한 폴더에서 마켓플레이스를 등록합니다.

```sh
gh repo clone paul4you-isaac/booktalk-review-plugin
cd booktalk-review-plugin
codex plugin marketplace add "$PWD"
```

데스크톱 앱을 다시 연 뒤 Plugins Directory의 **북토크 서평 플러그인**에서 **북토크 서평**을 설치합니다. 새 ChatGPT Work 또는 Codex 대화에서 `@booktalk-review`를 선택합니다. 스킬을 지정하려면 `$conversational-review`를 사용합니다.

ChatGPT 워크스페이스 관리자는 **Admin Console → Plugins → Add → Import marketplace**에서 저장소 URL을 입력하고 Path를 비워 둘 수 있습니다. 비공개 저장소를 읽을 수 있는 GitHub 계정으로 연결합니다. 워크스페이스와 클라이언트의 권한에 따라 설치와 사용할 수 있는 도구가 달라집니다. [GitHub 마켓플레이스 가져오기](https://help.openai.com/en/articles/20001504-importing-and-syncing-plugin-marketplaces-from-github)

## 대화에서 서평 쓰기

1. 서점 링크나 EPUB, PDF 등 책 자료를 첨부합니다. 둘 다 없으면 저자와 제목을 알려 주세요. 인터넷 서점에서 후보를 찾고, 후보가 하나여도 책과 판본을 먼저 확인받습니다.
2. 브리핑을 들은 뒤 한 질문씩 답합니다. 원문을 첨부하면 관련 대목을 찾아 실제 구절을 확인합니다. EPUB을 열 수 없는 환경에서는 텍스트가 들어 있는 PDF, DOCX, TXT, Markdown 또는 관련 구절을 제공할 수 있습니다.
3. "이제 서평을 써 주세요"라고 말하면 초안을 작성합니다. 빼고 싶은 내용과 수정할 부분은 대화에서 알려 주세요.
4. 글을 확정하면 제목부터 마지막 문장까지 복사용 Markdown 코드 블록으로 받습니다. 편집 기능이 있는 화면에서는 같은 글을 편집할 수 있습니다.
5. 확정 원고로 전체 낭독 MP3와 개별 카드뉴스 PNG 10개를 만듭니다. 확인한 판본의 실제 표지가 1장에 들어갑니다. 2장부터 10장까지는 확정 서평의 내용에 맞춰 제작합니다. 원하는 그림 지침이나 참고 이미지가 있으면 함께 제공해 주세요.

대화만 진행할 때 별도 음성 서버는 필요하지 않습니다. EPUB에서 로컬 원문을 읽으려면 Python을 실행할 수 있어야 합니다. 낭독과 카드뉴스 제작에는 아래의 로컬 도구 또는 대화에서 실제 파일을 생성할 수 있는 음성·이미지 도구가 필요합니다. 도구를 사용할 수 없는 화면에서 작업했다면, 확정 원고를 가지고 로컬 도구를 사용할 수 있는 환경에서 결과물 제작을 이어 갈 수 있습니다.

## 별도 음성 북토크 브라우저

여기서는 두 사람의 음성을 로컬에 저장할 수 있습니다. Node.js 24 이상, OpenAI API 키, 마이크와 AudioWorklet을 지원하는 Chromium 계열 브라우저가 필요합니다.

1. 현재 작업 폴더에서 음성 서비스를 시작합니다. API 키는 서비스 프로세스의 환경 변수에 넣습니다. 기존에 키 없이 실행했다면 맨 아래의 종료 명령을 먼저 사용합니다.

   ```bash
   read -rsp 'OpenAI API key: ' OPENAI_API_KEY
   export OPENAI_API_KEY
   printf '\n'
   node plugins/booktalk/app/cli.mjs launch --workspace "$PWD"
   unset OPENAI_API_KEY
   ```

2. Codex 대화에서 `@booktalk-review`를 선택하고 별도 브라우저에서 음성 북토크를 열어 달라고 합니다. Codex에서 브라우저를 직접 열 수 없으면 같은 컴퓨터에서 표시된 링크를 사용합니다.

등록 없이 화면만 사용하려면 다음 명령을 실행합니다. `--open`을 생략하면 주소만 표시합니다.

```sh
node plugins/booktalk/app/cli.mjs launch --workspace "$PWD" --open
```

- 알라딘, 예스24, 교보문고의 상품 링크를 넣거나 **저자와 제목으로 서점에서 찾기**를 엽니다. 제목과 저자로 찾은 후보는 출처와 책 정보를 보여 준 뒤 직접 선택할 때까지 기다립니다.
- **브리핑 듣기**를 누른 뒤 **말하기**로 답을 녹음하고 **말하기 끝내기**를 누릅니다. 진행자 음성은 AI가 생성하며, 한국어 답변은 OpenAI API에서 전사합니다. 마이크를 사용할 수 없으면 텍스트로 답할 수 있습니다.
- “이제 서평 써줘”라고 말하거나 **서평 써줘** 버튼을 누르면 그 시점까지의 내용으로 초안을 작성합니다. **글 복사**로 가져간 뒤 페이스북에 직접 게시합니다.
- **책별 기록**에서 같은 책의 날짜별 녹음과 서평을 엽니다. 연결이 끊기면 서버에 이미 도착한 녹음은 **저장된 녹음 복구**로 들을 수 있습니다. 현재 탭에만 남은 녹음과 아직 저장하지 못한 초안은 탭을 유지한 채 연결 후 재시도하세요.
- ChatGPT에서 이어 쓰려면 브라우저의 **ChatGPT에서 서평 이어 쓰기**를 엽니다. 가져갈 감상이나 메모를 직접 넣고, 복사할 책 정보와 메모를 확인합니다. 복사한 내용을 `@booktalk-review` 대화에 붙여 넣습니다. 이 단계에서 녹음이나 전체 대화 기록을 가져오려면 사용자가 직접 선택해 제공해야 합니다.

## EPUB 원문과 카드뉴스

이 두 작업은 Codex 대화에서 `@booktalk-review`를 선택해 요청할 수 있습니다.

- **원문 확인.** EPUB을 첨부하고 찾을 표현이나 기억나는 맥락을 말합니다. Python 3.10 이상을 사용하는 원문 도구가 해당 장과 문단, 짧은 근거 구절을 찾습니다. 실제 책표지 한 장을 추출할 수도 있습니다.
- **카드뉴스 제작.** 완성한 서평을 지정합니다. 이미지 생성 기능이 있으면 별도 삽화 10장을 만든 뒤, 로컬 Chromium에서 한글 문구와 1장의 실제 표지를 배치합니다. `--review-series`를 사용하면 번호 01부터 10까지, 서로 다른 삽화, 첫 카드의 표지를 확인해 각각 1080×1080 PNG로 저장합니다. 한글 글꼴이 필요합니다.

이미 삽화가 있는 경우 아래 예시로 직접 렌더링할 수 있습니다. 이미지 경로는 계획 파일의 폴더를 기준으로 합니다. 표지를 추가하려면 카드에 `cover` 경로를 지정합니다.

```json
{
  "series": "예시 책 · 서평 2부",
  "start": 11,
  "total": 20,
  "cards": [
    {
      "title": "책이 남긴 질문",
      "lines": ["책을 덮고도 그 질문이 남았다."],
      "art": "art-11.png"
    }
  ]
}
```

```sh
python3 plugins/booktalk/app/epub_reference.py "/경로/책.epub" --find "기억하는 표현"
node plugins/booktalk/app/render_cards.mjs --plan "/경로/plan.json" --out "/경로/카드"
```

확정 서평에서 만드는 10장 세트에는 카드 10개를 계획에 넣고, 첫 카드에만 `cover`를 지정한 뒤 `--review-series`를 추가합니다. 위 예시는 기존 연작에 카드를 추가할 때 사용하는 단독 렌더링입니다.

## 서평 낭독 MP3

Codex 대화에서 `@booktalk-review`를 선택하고 "이 원고를 제목부터 끝까지 소리 내어 읽어 주세요"라고 요청합니다. `review-narration` 스킬은 UTF-8 Markdown 또는 텍스트의 순서와 문단을 유지하며 한국어 합성 음성으로 MP3를 만듭니다. 설치를 마치면 낭독은 오프라인에서 실행됩니다.

Python 3.10 이상, MP3 인코딩이 가능한 FFmpeg, Piper와 한국어 모델이 필요합니다. 모델의 `.onnx`와 `.onnx.json` 파일은 같은 폴더에 둡니다. 시험에 사용한 모델은 Piper KSS 한국어 음성입니다. [모델 파일과 설정](https://huggingface.co/rhasspy/piper-voices/tree/main/ko/ko_KR/kss/medium)

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install 'piper-tts>=1.4,<2'
python plugins/booktalk/app/narrate_review.py "/경로/서평.md" \
  --model "/경로/ko_KR-kss-medium.onnx" \
  --out "review-narration/서평.mp3"
```

모델 경로를 `BOOKTALK_PIPER_MODEL`에 설정하면 `--model`을 생략할 수 있습니다. 낭독 속도는 `--speed`로 조절하며 1이 모델 기본 속도입니다. 원고와 생성된 MP3는 로컬에 저장됩니다.

macOS에서는 Piper 대신 시스템에 설치된 한국어 음성을 사용할 수 있습니다. `say -v '?'`에서 `ko_KR` 음성 이름을 확인합니다. FFmpeg와 Python은 필요합니다.

```sh
python3 plugins/booktalk/app/narrate_review.py "/경로/서평.md" \
  --mac-voice "Sora" --out "review-narration/서평.mp3"
```

## 저장과 서비스

세션마다 작업 폴더의 `booktalk-sessions/<세션 ID>/`에 책 정보와 출처인 `session.json`, 녹음 `booktalk.wav`, 서평 `review.md`를 저장합니다. 진행 중에는 음성 구간을 같은 폴더에 임시로 저장합니다. 대화 텍스트는 화면의 세션 메모리와 OpenAI 처리 요청에 사용합니다. 서평 복사나 녹음 재생에 필요한 로컬 서비스 주소에는 접속 키가 있으며, 해당 컴퓨터에서 개인용으로 사용합니다.

서비스는 루프백 주소에 바인딩됩니다. Codex의 실행 환경과 브라우저가 같은 컴퓨터에 있어야 하며, 원격 Codex 작업의 루프백 주소는 개인 컴퓨터에서 직접 열리지 않습니다. 녹음은 누적 발화 30분까지 WAV로 저장할 수 있습니다. 모델을 교체할 때는 시작 전에 `BOOKTALK_TEXT_MODEL`, `BOOKTALK_VOICE_MODEL`, `BOOKTALK_TRANSCRIBE_MODEL`을 설정합니다.

책 자료, 녹음, 대화 기록, 원고와 제작물은 이 배포 저장소 밖의 개인 작업 폴더에 둡니다. 브라우저에서 ChatGPT로 옮기는 정보는 복사 전에 화면에서 확인할 수 있습니다.

```sh
node plugins/booktalk/app/cli.mjs stop --workspace "$PWD"
npm --prefix plugins/booktalk test
python3 -m unittest discover -s plugins/booktalk/test -p '*_test.py'
```

공식 참고 문서는 [Codex 플러그인 패키징](https://developers.openai.com/plugins/build/plugins), [Responses 웹 검색](https://developers.openai.com/api/docs/guides/tools-web-search), [Realtime 대화](https://developers.openai.com/api/docs/guides/realtime-conversations), [음성 전사](https://developers.openai.com/api/reference/resources/audio)입니다.
