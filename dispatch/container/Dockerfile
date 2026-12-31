# Image for unattended agent sessions: Claude Code, git, gh, Playwright's Chromium, a JDK and the Android SDK,
# behind a default-deny egress firewall that the container applies to itself at startup. See README.md.
FROM node:24-trixie

ENV DISABLE_AUTOUPDATER=1 \
    CLAUDE_CODE_PLUGIN_PREFER_HTTPS=1 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

RUN set -eux; \
    install -d -m 0755 /etc/apt/keyrings; \
    curl -fsSL -o /etc/apt/keyrings/githubcli-archive-keyring.gpg \
      https://cli.github.com/packages/githubcli-archive-keyring.gpg; \
    chmod 0644 /etc/apt/keyrings/githubcli-archive-keyring.gpg; \
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
      >/etc/apt/sources.list.d/github-cli.list; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
      ca-certificates curl dnsutils gh git iproute2 ipset iptables jq openssh-client procps tmux \
      util-linux; \
    rm -rf /var/lib/apt/lists/*; \
    test -x /usr/bin/setpriv

# The browsers live outside /home/node, which the home volume shadows, and are not writable by node.
ARG PLAYWRIGHT_VERSION=1.64.1
RUN set -eux; \
    npx -y "playwright@${PLAYWRIGHT_VERSION}" install --with-deps chromium; \
    rm -rf /var/lib/apt/lists/* /root/.npm

# Android builds: a JDK, the SDK command-line tools and the platform and build tools that Android Gradle
# Plugin 9.5 asks for by default. AGP 9.5.0 is the first release with an official linux_arm64 aapt2 on
# Google's Maven, so this arm64 image needs no emulation. The SDK lives outside /home/node, which the home
# volume shadows, and node owns it so that AGP can fetch another platform a project asks for. The layer sits
# before Claude Code's, so a Claude Code update does not rebuild it.
# Command-line tools 15859902 (22.0) are the newest with a Java sdkmanager: from 16111833 (23.0) on, sdkmanager
# runs an x86-64 `android` CLI, which this arm64 image cannot run. Installing a package with `yes` accepts
# the licences. Platform 37.2 is the newest stable one; a project on an older compileSdk downloads its own.
ARG CMDLINE_TOOLS_VERSION=15859902
ARG CMDLINE_TOOLS_SHA1=040d3996a65543d22ec4bf73e4c37aa37a8d4af4
ENV ANDROID_HOME=/opt/android-sdk
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends openjdk-25-jdk-headless unzip; \
    rm -rf /var/lib/apt/lists/*; \
    curl -fsSL -o /tmp/cmdline-tools.zip \
      "https://dl.google.com/android/repository/commandlinetools-linux-${CMDLINE_TOOLS_VERSION}_latest.zip"; \
    echo "${CMDLINE_TOOLS_SHA1}  /tmp/cmdline-tools.zip" | sha1sum -c -; \
    install -d "${ANDROID_HOME}/cmdline-tools"; \
    unzip -q /tmp/cmdline-tools.zip -d "${ANDROID_HOME}/cmdline-tools"; \
    mv "${ANDROID_HOME}/cmdline-tools/cmdline-tools" "${ANDROID_HOME}/cmdline-tools/latest"; \
    rm /tmp/cmdline-tools.zip; \
    yes | "${ANDROID_HOME}/cmdline-tools/latest/bin/sdkmanager" --install "platforms;android-37.2" "build-tools;36.0.0"; \
    chown -R node:node "${ANDROID_HOME}"; \
    java -version; \
    test -f "${ANDROID_HOME}/licenses/android-sdk-license"; \
    test -d "${ANDROID_HOME}/platforms/android-37.2"; \
    test -d "${ANDROID_HOME}/build-tools/36.0.0"

# Claude Code follows npm's `stable` tag: the poll (dispatch/launchd/job.ts) and the setup's `container`
# phase pass the exact version with --build-arg, so a new release rebuilds from this layer on. A build
# without the argument installs whatever `stable` names when it runs.
# Installed as root into /usr/local, so node cannot update or replace it. The npm link gives way to
# claude-guard.sh, which runs the real binary through /usr/local/libexec/claude-code.
ARG CLAUDE_CODE_VERSION=stable
RUN set -eux; \
    npm install -g "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}"; \
    rm -rf /root/.npm; \
    test -L /usr/local/bin/claude; \
    install -d -m 0755 /usr/local/libexec; \
    ln -s "$(readlink -f /usr/local/bin/claude)" /usr/local/libexec/claude-code; \
    rm /usr/local/bin/claude; \
    /usr/local/libexec/claude-code --version

COPY init-firewall.sh entrypoint.sh claude-guard.sh /usr/local/bin/
RUN set -eux; \
    cd /usr/local/bin; \
    mv claude-guard.sh claude; \
    chown root:root init-firewall.sh entrypoint.sh claude; \
    chmod 0755 init-firewall.sh entrypoint.sh claude

# Root, so the entrypoint can apply the firewall; sessions run as node through docker exec.
WORKDIR /home/node
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
