# Correction Arm, Phase 0: picking the speech-to-text vendor

Status: 10 Dec 2026. Desk research done, live probe not run yet. The full plan is the approved Correction Arm plan; this note covers only the vendor choice the founder makes before Phase 2.

## Why a second vendor
Claude does not accept audio. A client voice note has to become text before HQ can read it.

## What the public numbers say (indicative only; to be confirmed on our own recordings)
- Generic speech recognition does noticeably worse on Nigerian English than on US/UK English.
  - A zero-shot test found Whisper makes about 3.5 times more word errors on Nigerian English than on its reference set.
  - AfriSpeech-MultiBench reports a pronounced drop across Nigeria, Ghana and South Africa.
- On one African-accented English table in that benchmark, word error rates were:

  | Model | Average WER (lower is better) |
  |---|---|
  | Gemini 2.5 Flash | 23.5% |
  | Whisper large-v3 | 27.2% |
  | Google Chirp V3 | 31.9% |

  Those were medical recordings, not student voice notes.
- Off-the-shelf Whisper handles Pidgin poorly: about 35% word errors in one self-reported test.

Conclusion: published benchmarks cannot pick the vendor for us. We test on our own voice notes.

## Shortlist for the probe

All prices are list prices to re-check on each vendor's page. Naira figures use ₦1,500 to the dollar.

| Vendor / model | Price | Note |
|---|---|---|
| OpenAI gpt-4o-transcribe | about $0.006/min (≈ ₦9/min) | Strong general accuracy. API data is not used for training by default. |
| OpenAI gpt-4o-mini-transcribe | about $0.003/min | Cheaper check of whether "mini" is good enough. |
| Google Gemini (Flash), audio in | very low per minute (confirm) | Best of the three on the African-accent table above. It can also be asked to return timestamps and keep Pidgin as spoken. |
| Deepgram Nova-3 | about $0.0043–0.0077/min | Fast, with word timestamps. Check its model-improvement opt-out and its cost. |
| AssemblyAI Universal | about $0.0025/min (sources disagree) | Cheapest full-featured option. Confirm its data-use terms. |

A 5-minute voice note costs roughly ₦20–₦45 on any of these. Cost does not decide; accuracy and data terms do.

## The probe: what the founder provides
1. **6–8 real-style voice notes**, 2–6 minutes each, recorded the way clients do it:
   - flipping pages ("for page twenty-three, he said…");
   - with background noise;
   - at least two with some Pidgin or Yoruba/Igbo mixed in;
   - including names, technical terms, and chapter and section numbers.

   Old WhatsApp voice notes from real corrections are best, if the clients' privacy is respected: use them internally only and delete them after the probe.
2. **A typed "truth" for each**: what was actually said, or at least the list of corrections it contains.
3. **API keys** for the vendors to try. Each has a free tier or free credit.

## Samples received
- **Sample 1, EC-00032 (Tue 9 Dec 2026).**
  - A WhatsApp voice note, 5 min 22 s, Ogg/Opus, 48 kHz, mono, 790 KB.
  - The corrections in it have not been done yet, so it is a live job as well as a test sample.
  - Design consequence: clients already have their corrections as WhatsApp voice notes. The Corrections tab must therefore accept an **uploaded audio file** (.ogg/.opus/.m4a/.mp3), not only the in-page recorder, and every vendor must accept Ogg/Opus.

### Baseline: local Whisper large-v3-turbo on sample 1 (10 Dec)

The run was on the laptop CPU (int8), forced English, with a short generic academic prompt. It took **411 s for 322 s of audio**. The transcript is kept outside the repo because it is client data.

**What came through**
- The structure was fully readable. Every request could be found:
  - broaden the title to name the machine-learning methods;
  - rewrite the aim to follow the title;
  - objectives 2–4: design with the named classifiers, integrate the explainable-AI model, implement and evaluate;
  - the system architecture and models in Chapter 3 are "not well defined";
  - the progress-1 slides should cover Chapters 1–3 and leave the application out.

**What it got wrong**
- **Domain terms:** "SHAP" became "sharp".
- **One objective was garbled:** "audit and prepare the available … experimental".

**What this means for the build**
- **Prime the transcription with the project's own words.** Give the speech-to-text step the title, the objectives and the key terms from the approved chapters (SHAP, the classifier names). It costs nothing and fixes exactly these errors. Every vendor in the probe gets the same priming.
- **Expect corrections to arrive in parts.** The client said "I'll send it after this voice note". The Corrections tab therefore takes several inputs per submission, and lets the client add more before sending.
- **Most items here are not text patches.** They should go to the other arms:
  - the title change → the topic change arm ("refine");
  - the aim and objectives → an Opus redraft;
  - the slides → the presentation arm;
  - the Chapter 3 architecture → content added to Chapter 3.
- **The client relayed that the co-supervisor thought the slides were AI-generated.** Raise it with the founder as a quality signal for the presentation arm.

## What we score, per vendor
- **Correction recall** (the score that decides): of the corrections in the truth list, how many can a reader find in the transcript.
- Word accuracy on names, numbers and chapter/section references, which is where Whisper-style models "correct" Nigerian speech into wrong words.
- Whether Pidgin is kept as spoken, not translated or dropped.
- Timestamps, so the worker can jump to "03:12" in the audio.
- Format support for both phones: Android records webm/opus and iPhone Safari records mp4/aac. Either both formats are accepted directly, or HQ must convert them.
- Data terms: no training on our audio, and a retention period we can live with.
- Price per minute, logged into `AiUsageLog` like Claude spend.

## Decision
The founder picks one vendor, and optionally a second as a fallback if the first is down. Its key is then stored as an admin setting, the same way the Anthropic key is.

## Sources
- AfriSpeech-MultiBench: https://arxiv.org/html/2511.14255
- Whisper on Nigerian English: https://github.com/tumbafavour/naija-asr-eval
- Nigerian English and Pidgin error taxonomy: https://github.com/nadinev6/naija-asr-benchmark
- Price comparison (third party): https://convertaudiototext.com/blog/speech-to-text-api-pricing-2026
- Price and data-use comparison (third party): https://transcriptionindex.com/transcription-apis/
