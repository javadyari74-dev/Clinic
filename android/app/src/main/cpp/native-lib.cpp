// Starts Node.js (nodejs-mobile's libnode.so) on the calling thread and
// forwards its stdout/stderr to logcat under the tag "ClinicNode".
#include <jni.h>
#include <android/log.h>
#include <pthread.h>
#include <unistd.h>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#include "node.h"

namespace {

const char *kTag = "ClinicNode";
int pipeStdout[2];
int pipeStderr[2];

void *forward(void *arg) {
    const int fd = *static_cast<int *>(arg);
    const int priority = (fd == pipeStderr[0]) ? ANDROID_LOG_WARN : ANDROID_LOG_INFO;
    char buf[2048];
    ssize_t n;
    while ((n = read(fd, buf, sizeof buf - 1)) > 0) {
        if (buf[n - 1] == '\n') --n;
        buf[n] = 0;
        __android_log_write(priority, kTag, buf);
    }
    return nullptr;
}

void redirectStdio() {
    setvbuf(stdout, nullptr, _IOLBF, 0);
    setvbuf(stderr, nullptr, _IONBF, 0);
    if (pipe(pipeStdout) == -1 || pipe(pipeStderr) == -1) return;
    dup2(pipeStdout[1], STDOUT_FILENO);
    dup2(pipeStderr[1], STDERR_FILENO);
    pthread_t t1, t2;
    if (pthread_create(&t1, nullptr, forward, &pipeStdout[0]) == 0) pthread_detach(t1);
    if (pthread_create(&t2, nullptr, forward, &pipeStderr[0]) == 0) pthread_detach(t2);
}

}  // namespace

extern "C" JNIEXPORT jint JNICALL
Java_ir_doctoryari_clinic_NodeRunner_startNodeWithArguments(JNIEnv *env, jclass, jobjectArray arguments) {
    const jsize count = env->GetArrayLength(arguments);

    // node::Start expects all argv strings in one contiguous block.
    std::vector<std::string> args;
    size_t total = 0;
    for (jsize i = 0; i < count; i++) {
        auto jstr = static_cast<jstring>(env->GetObjectArrayElement(arguments, i));
        const char *chars = env->GetStringUTFChars(jstr, nullptr);
        args.emplace_back(chars);
        env->ReleaseStringUTFChars(jstr, chars);
        env->DeleteLocalRef(jstr);
        total += args.back().size() + 1;
    }
    char *block = static_cast<char *>(calloc(total, 1));
    std::vector<char *> argv(count);
    char *pos = block;
    for (jsize i = 0; i < count; i++) {
        memcpy(pos, args[i].c_str(), args[i].size() + 1);
        argv[i] = pos;
        pos += args[i].size() + 1;
    }

    redirectStdio();
    return static_cast<jint>(node::Start(static_cast<int>(count), argv.data()));
}
