# AgenticVenus browser sandbox: everything is baked in here, so a new sandbox is ready in ~1-2 seconds
# (no apt-get / Chrome download at start-up any more).
FROM ubuntu:22.04
ENV DEBIAN_FRONTEND=noninteractive LANG=en_US.UTF-8

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl wget gnupg sudo git unzip zip jq xz-utils locales tzdata \
    xvfb x11vnc xdotool scrot imagemagick xclip openbox dbus-x11 x11-xserver-utils \
    fonts-liberation fonts-noto-core fonts-noto-color-emoji fonts-lohit-deva espeak-ng \
    python3 python3-pip python3-venv build-essential ripgrep sqlite3 tree \
    libreoffice-writer libreoffice-calc libreoffice-impress \
    ffmpeg pulseaudio pulseaudio-utils pandoc poppler-utils qpdf ghostscript tesseract-ocr tesseract-ocr-hin p7zip-full \
    && locale-gen en_US.UTF-8 && rm -rf /var/lib/apt/lists/*

# Real Google Chrome (not Chromium): extensions, sign-in and the normal Chrome UI work.
RUN curl -fsSL -o /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb \
    && apt-get update && apt-get install -y /tmp/chrome.deb && rm -f /tmp/chrome.deb && rm -rf /var/lib/apt/lists/*

# Node 22 (the in-sandbox agent runner needs it)
RUN curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt-get install -y nodejs && rm -rf /var/lib/apt/lists/*

# noVNC: the live view of the browser window that the website embeds (port 6080)
RUN git clone --depth 1 --branch v1.4.0 https://github.com/novnc/noVNC.git /opt/noVNC \
    && git clone --depth 1 --branch v0.11.0 https://github.com/novnc/websockify /opt/noVNC/utils/websockify \
    && ln -s /opt/noVNC/vnc.html /opt/noVNC/index.html \
    && ln -s /opt/noVNC/utils/novnc_proxy /usr/local/bin/novnc_proxy

RUN useradd -m -s /bin/bash user && echo "user ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/user
USER user
WORKDIR /home/user

RUN pip3 install --user -q pandas numpy matplotlib openpyxl xlsxwriter python-docx python-pptx reportlab pypdf pdfplumber \
    pillow requests beautifulsoup4 lxml scipy markdown pytesseract qrcode tabulate python-dateutil xlrd

# Browser driver for the agent runner, installed once here instead of on every new sandbox.
RUN mkdir -p /home/user/runner /home/user/work /home/user/Documents /home/user/Downloads /tmp/jobs \
    && cd /home/user/runner && echo '{}' > package.json && npm i playwright-core@1.49.1 --no-audit --no-fund --silent \
    && mkdir -p /home/user/.npm-global && npm config set prefix /home/user/.npm-global \
    && echo 'export PATH="$HOME/.local/bin:$HOME/.npm-global/bin:$PATH"' >> /home/user/.bashrc

# Marks the sandbox as "already set up" (same markers pcSetupScript writes; keep the version equal to PC_SETUP_VERSION in lib/pc-toolbelt.ts).
RUN echo 9 > /home/user/.code-version && touch /home/user/.code-ready /home/user/.pc-apps-full /home/user/.browser-ready

# The e2b desktop SDK runs `startxfce4` after it starts the X server. Here that name starts ONLY the browser window
# (openbox is just a window manager, no desktop, no panel, no icons). The browser fills the whole screen.
USER root
COPY session.sh /usr/local/bin/startxfce4
RUN chmod +x /usr/local/bin/startxfce4
# Chrome policy: uBlock Origin Lite is force-installed by Chrome, downloads go to ~/Downloads without a prompt.
RUN mkdir -p /etc/opt/chrome/policies/managed
COPY chrome-policy.json /etc/opt/chrome/policies/managed/venus.json
COPY newtab/index.html newtab/avatar.css /home/user/venus-newtab/
RUN chown -R user:user /home/user/venus-newtab
USER user
