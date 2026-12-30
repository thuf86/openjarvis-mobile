# App Android do OpenJarvis

O app reaproveita a interface React de `frontend/` dentro do Capacitor 9.

| Onde a IA roda | O que funciona |
|---|---|
| No computador (`jarvis mobile`) | Tudo: agentes, fontes de dados, pesquisa, painel, modelos grandes |
| No celular (llama.cpp) | Conversa sem internet com modelos GGUF |

## Conectar ao computador

```bash
uv sync --extra server
uv run jarvis mobile
```

No app: **Computador → Ler QR code**. Opções do comando:

- `--port 8010`: usa outra porta
- `--url https://meu-endereco`: oferece também um endereço próprio (Tailscale, túnel)
- `--new-key`: troca a chave e desconecta os celulares antigos
- `--show-only`: mostra o código sem iniciar o servidor

A chave fica em `~/.openjarvis/mobile.json`. O servidor recusa pedidos sem ela, e
o app não a envia por `http://` para fora da rede local.

## Onde está cada parte

| Parte | Caminho |
|---|---|
| Tradução (`tx('English')` e dicionário) | `frontend/src/lib/i18n/` |
| Conexão, modelos locais, voz | `frontend/src/lib/mobile/` |
| Telas próprias do celular | `frontend/src/components/Mobile/`, `ConnectPage.tsx`, `DeviceModelsPage.tsx` |
| Motor local (C++ e JNI) | `frontend/android/app/src/main/cpp/` |
| Plugin Android | `frontend/android/app/src/main/java/ai/openjarvis/mobile/llm/` |
| Comando do computador | `src/openjarvis/cli/mobile_cmd.py` |

Texto novo na tela: escreva `tx('Text in English')` e inclua a tradução em
`pt-BR.json`. O teste `i18n.test.ts` falha se faltar ou sobrar alguma.

## Compilar

Precisa de Node 24, npm 11.19, JDK 21 e do SDK do Android (NDK 28.2, CMake 3.31.6).

```bash
cd frontend
npm ci --ignore-scripts
npm run mobile:sync
cd android && ./gradlew :app:assembleRelease
```

O APK sai **sem assinatura**; assine com `apksigner` e a sua chave. O GitHub
Actions (`.github/workflows/android.yml`) compila e testa em emuladores.

## Testes

```bash
cd frontend
npm test                                                    # interface
LLAMA_CPP_DIR=/caminho/llama.cpp scripts/test-native-engine.sh   # motor local
node android/e2e/run.mjs app-e2e.apk saida                  # app em um aparelho
cd .. && uv run pytest tests/cli/test_mobile_cmd.py         # pareamento
```
