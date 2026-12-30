/* tinyasr-cli — thin C wrapper around libtinyasr.a for the Node worker.
 * Usage: tinyasr-cli <ar.tzf> <silero_vad.onnx> <tinypar.tpar|-> <lang> <pcm.f32> [beam]
 * Input: raw f32le mono 16 kHz samples. Output: JSON {"version":10,"lang":"ar","segments":[...]}.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include "tinyasr.h"

#define CHUNK_SAMPLES 16000 /* 1 second */

int main(int argc, char **argv) {
    if (argc < 6 || argc > 7) {
        fprintf(stderr, "usage: %s <asr.tzf> <vad.onnx> <para.tpar|-> <lang> <pcm.f32|-> [beam]\n", argv[0]);
        return 2;
    }
    const char *asr_path = argv[1], *vad_path = argv[2], *para_path = argv[3];
    const char *lang = argv[4], *pcm_path = argv[5];
    uint32_t beam = (argc == 7) ? (uint32_t)atoi(argv[6]) : 4;
    char err[1024] = {0};

    tinyasr_models *m = tinyasr_load_file(asr_path, vad_path, err, sizeof err);
    if (!m) { fprintf(stderr, "load: %s\n", err); return 3; }
    if (strcmp(para_path, "-") != 0) {
        if (!tinyasr_set_para_file(m, para_path, err, sizeof err)) {
            fprintf(stderr, "para: %s\n", err);
            tinyasr_free(m);
            return 4;
        }
    }
    const char *threads_env = getenv("TINYASR_THREADS");
    uint32_t threads = threads_env ? (uint32_t)atoi(threads_env) : 2;
    if (threads > 1) tinyasr_set_threads(m, threads);

    tinyasr_file *f = tinyasr_file_new(m, lang, beam, err, sizeof err);
    if (!f) { fprintf(stderr, "file: %s\n", err); tinyasr_free(m); return 5; }

    FILE *in = strcmp(pcm_path, "-") == 0 ? stdin : fopen(pcm_path, "rb");
    if (!in) { perror("pcm"); tinyasr_file_free(f); tinyasr_free(m); return 6; }

    float *buf = (float *)malloc(sizeof(float) * CHUNK_SAMPLES);
    if (!buf) { fprintf(stderr, "oom\n"); return 7; }

    printf("{\"version\":%u,\"lang\":\"%s\",\"segments\":[", tinyasr_version(), lang);
    int first = 1;
    for (;;) {
        size_t n = fread(buf, sizeof(float), CHUNK_SAMPLES, in);
        if (n > 0) {
            tinyasr_file_push(f, buf, n);
            const char *out;
            while ((out = tinyasr_file_next(f)) != NULL && *out) {
                /* out is a JSON array of {"text","start","end"} */
                const char *p = out;
                if (*p == '[') p++;
                size_t len = strlen(p);
                while (len > 0 && (p[len-1] == ']' || p[len-1] == ' ')) len--;
                if (len > 0) {
                    printf("%s%.*s", first ? "" : ",", (int)len, p);
                    first = 0;
                }
            }
        }
        if (n < CHUNK_SAMPLES) break;
    }
    tinyasr_file_finish(f);
    const char *out;
    while ((out = tinyasr_file_next(f)) != NULL && *out) {
        const char *p = out;
        if (*p == '[') p++;
        size_t len = strlen(p);
        while (len > 0 && (p[len-1] == ']' || p[len-1] == ' ')) len--;
        if (len > 0) {
            printf("%s%.*s", first ? "" : ",", (int)len, p);
            first = 0;
        }
    }
    printf("]}\n");
    fflush(stdout);

    free(buf);
    if (in != stdin) fclose(in);
    tinyasr_file_free(f);
    tinyasr_free(m);
    return 0;
}
