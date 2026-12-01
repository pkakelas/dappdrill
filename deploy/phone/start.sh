#!/bin/sh
# Boots the phone: the AVD is made on the first start, in the volume, and its disk is kept from then on. The adb
# server listens on every address of the container (-a), which the compose network alone reaches.
set -e
AVD="$ANDROID_AVD_HOME/phone.avd"
if [ ! -f "$ANDROID_AVD_HOME/phone.ini" ]; then
  mkdir -p "$AVD"
  printf 'avd.ini.encoding=UTF-8\npath=%s\ntarget=android-35\n' "$AVD" > "$ANDROID_AVD_HOME/phone.ini"
  cat > "$AVD/config.ini" <<CONFIG
AvdId=phone
avd.ini.encoding=UTF-8
PlayStore.enabled=no
abi.type=x86_64
hw.cpu.arch=x86_64
hw.cpu.ncore=${PHONE_CORES:-4}
hw.ramSize=${PHONE_RAM_MB:-4096}
hw.lcd.width=1080
hw.lcd.height=2400
hw.lcd.density=420
hw.keyboard=yes
hw.gpu.enabled=no
image.sysdir.1=system-images/android-35/google_apis/x86_64/
tag.id=google_apis
disk.dataPartition.size=6G
CONFIG
  echo "made the phone's AVD"
fi
# A phone stopped hard leaves its lock files behind, and the emulator won't start with them there.
rm -f "$AVD"/*.lock "$AVD"/*/*.lock 2>/dev/null || true

adb -a -P 5037 nodaemon server &
# No snapshot: the phone boots cold (about a minute) and its wallets are never put back to an earlier state.
# The container ends with the emulator, so Docker starts it again.
emulator -avd phone -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect -accel on &
wait $!
