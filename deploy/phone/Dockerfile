# One Android phone for the tests with a wallet on a phone (docs/plans/phone-wallets.md): an emulator, and its adb
# server open to the compose network. It needs /dev/kvm. Its disk is in the `phone` volume, so the wallets prepared
# on it carry on across restarts; `phone-prepare` in compose.yml sets them up the first time.
#
# The SDK pieces are pinned and checked against the sha1 Google lists for them (repository2-3.xml, sys-img2-3.xml).
# The worker's adb is the same platform-tools (Dockerfile.worker): an adb client and server of different versions
# don't talk.
FROM debian:bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl unzip tini \
     libpulse0 libnss3 libxcomposite1 libxcursor1 libxdamage1 libxi6 libxtst6 libasound2 libgl1 libegl1 \
     libxkbfile1 libxrandr2 libdbus-1-3 libx11-xcb1 libxkbcommon0 libfontconfig1 libbsd0 \
  && rm -rf /var/lib/apt/lists/*

ENV ANDROID_HOME=/opt/android ANDROID_SDK_ROOT=/opt/android ANDROID_AVD_HOME=/data/avd
ENV PATH=/opt/android/platform-tools:/opt/android/emulator:$PATH

# fetch <file under dl.google.com/android/repository> <sha1> <folder it is unpacked in>
RUN set -e; fetch() { \
      curl -fsSL -o /tmp/p.zip "https://dl.google.com/android/repository/$1"; \
      echo "$2  /tmp/p.zip" | sha1sum -c -; \
      mkdir -p "$3"; unzip -q /tmp/p.zip -d "$3"; rm /tmp/p.zip; }; \
    fetch platform-tools_r37.0.3-linux.zip e1579b288a7ae4e9bc28dedec6a154d78b3c04ed /opt/android; \
    fetch emulator-linux_x64-16970787.zip 5f7314368fc6c05c937f6991bb4106214dc389e7 /opt/android; \
    fetch sys-img/google_apis/x86_64-35_r09.zip 0103e6dab21290c4b9d16550a3ce99476f884eef /opt/android/system-images/android-35/google_apis

COPY start.sh /usr/local/bin/phone-start
EXPOSE 5037
HEALTHCHECK --interval=10s --start-period=180s --retries=30 CMD [ "$(adb -P 5037 shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ]
ENTRYPOINT ["tini", "--", "phone-start"]
