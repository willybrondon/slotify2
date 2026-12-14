#!/bin/bash

# Update and clear screen
sudo apt update && clear

# Use PUBLIC_IP from environment if set, otherwise prompt the user
if [ -n "$PUBLIC_IP" ]; then
    public_ip="$PUBLIC_IP"
    echo "Using PUBLIC_IP from environment: $public_ip"
else
    get_public_ip=$(wget -T 10 -t 1 -4qO- "http://ip1.dynupdate.no-ip.com/" || curl -m 10 -4Ls "http://ip1.dynupdate.no-ip.com/" | grep -m 1 -oE '^[0-9]{1,3}(\.[0-9]{1,3}){3}$')
    read -p "Public IPv4 address / hostname [$get_public_ip]: " public_ip
    until [[ -n "$get_public_ip" || -n "$public_ip" ]]; do
        echo "Invalid input."
        read -p "Public IPv4 address / hostname: " public_ip
    done
    [[ -z "$public_ip" ]] && public_ip="$get_public_ip"
fi
echo "PUBLIC_IP: $PUBLIC_IP"


# Use DOMAIN from environment if set, otherwise prompt the user
if [ -n "$DOMAIN" ]; then
    app_domain="$DOMAIN"
    echo "Using DOMAIN from environment as app_domain: $app_domain"
else
    read -p "Your app domain: " app_domain
fi

echo "DOMAIN: $DOMAIN"

# 4GB droplets often OOM-kill react-scripts; ensure 4G swap + low-mem CRA flags.
ensure_build_swap() {
  local want_mb=4096
  local have_mb=0
  if swapon --show --bytes 2>/dev/null | awk 'NR>1 {s+=$3} END {print int(s/1024/1024)}' | grep -q .; then
    have_mb=$(swapon --show --bytes 2>/dev/null | awk 'NR>1 {s+=$3} END {print int(s/1024/1024+0.5)}')
  fi
  have_mb=${have_mb:-0}
  if [ "$have_mb" -ge "$want_mb" ]; then
    echo "[swap] Active (${have_mb}M):"
    swapon --show || true
    return 0
  fi
  echo "[swap] Need >=${want_mb}M (have ${have_mb}M) — recreating /swapfile..."
  sudo swapoff /swapfile 2>/dev/null || true
  sudo rm -f /swapfile
  # fallocate can fail on some DO images; dd is the reliable fallback.
  if ! sudo fallocate -l 4G /swapfile 2>/dev/null; then
    sudo dd if=/dev/zero of=/swapfile bs=1M count=4096 status=progress
  fi
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
  swapon --show || true
  free -h || true
}

# Pause memory-heavy services so CRA has headroom on 4GB VPS.
pause_for_cra_build() {
  echo "[cra] Memory before build:"
  free -h || true
  if command -v pm2 >/dev/null 2>&1; then
    pm2 stop backend 2>/dev/null || true
    pm2 stop all 2>/dev/null || true
  fi
  sync || true
  # Drop caches when root (safe; pages reload on demand).
  if [ "$(id -u)" = "0" ]; then
    echo 3 > /proc/sys/vm/drop_caches 2>/dev/null || true
  fi
  free -h || true
}

resume_after_cra_build() {
  if command -v pm2 >/dev/null 2>&1; then
    pm2 start backend --update-env 2>/dev/null || pm2 restart backend 2>/dev/null || true
  fi
}

# CRA builds: no sourcemaps + capped heap to avoid OOM kill on small VPS.
run_cra_build() {
  local label="$1"
  shift
  pause_for_cra_build
  echo "Building ${label} (GENERATE_SOURCEMAP=false, max-old-space-size=2048, swap)..."
  # Force heap (do not inherit a bad NODE_OPTIONS from CI/ssh).
  export NODE_OPTIONS="--max-old-space-size=2048"
  export GENERATE_SOURCEMAP=false
  export DISABLE_ESLINT_PLUGIN=true
  export INLINE_RUNTIME_CHUNK=false
  export IMAGE_INLINE_SIZE_LIMIT=0
  export CI=false
  if "$@"; then
    resume_after_cra_build
    return 0
  fi
  echo "WARN: ${label} build failed once — retrying with heap 1536..."
  pause_for_cra_build
  export NODE_OPTIONS="--max-old-space-size=1536"
  if "$@"; then
    resume_after_cra_build
    return 0
  fi
  echo "WARN: ${label} build failed twice — last retry with heap 1024..."
  pause_for_cra_build
  export NODE_OPTIONS="--max-old-space-size=1024"
  "$@"
  local rc=$?
  resume_after_cra_build
  return $rc
}

# Update and clear screen
sudo apt update
sudo apt upgrade -y
clear
ensure_build_swap

# Install Node.js
echo "
################################################
#                INSTALL NODEJS                #
################################################
"
sudo apt install curl -y
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.1/install.sh | bash
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"
nvm install v18.20.2
node -v

# Install Nginx
echo "
################################################
#                INSTALL NGINX                 #
################################################
"
sudo apt install -y nginx
sudo systemctl status nginx
clear

# Install PM2
echo "
################################################
#                INSTALL PM2                   #
################################################
"
sudo apt install npm -y
npm install pm2 -g
clear

# Set up application configuration
# Use SECRET_KEY from environment if set, otherwise prompt the user
if [ -n "$SECRET_KEY" ]; then
    shared_secret_key="$SECRET_KEY"
    echo "Using SECRET_KEY from environment: $shared_secret_key"
else
    get_shared_secret_key="5TIvw5cpc0"
    read -p "Shared Secret key [5TIvw5cpc0]: " shared_secret_key
    [[ -z "$shared_secret_key" ]] && shared_secret_key="$get_shared_secret_key"
fi
  
echo "SECRET_KEY: $SECRET_KEY"  

# Use app name from environment if set, otherwise prompt the user
if [ -n "$APP_NAME" ]; then
    app_name="$APP_NAME"
    echo "Using APP_NAME from environment as app_name: $app_name"
else
    read -p "Your app name: " app_name
fi

echo "APP_NAME: $APP_NAME"



# Use DB_NAME from environment if set, otherwise prompt the user
if [ -n "$DB_NAME" ]; then
    db_name="$DB_NAME"
    echo "Using DB_NAME from environment as app_name: $db_name"
else
    read -p "Your bd name: " db_name
fi

echo "DB_NAME: $DB_NAME"

if [ -n "$JWT_SECRET" ]; then
    shared_jwt_secret="$JWT_SECRET"
    echo "the jwt_secret from environment is: $shared_jwt_secret"
else
    get_shared_jwt_secret="2FhKmINItB"
    read -p "Shared Jwt Secret [2FhKmINItB]: " shared_jwt_secret
    [[ -z "$shared_jwt_secret" ]] && shared_jwt_secret="$get_shared_jwt_secret"
fi


# Install MongoDB
echo "
################################################
#                INSTALL MONGODB               #
################################################
"
sudo apt install software-properties-common gnupg apt-transport-https ca-certificates -y
curl -fsSL https://pgp.mongodb.com/server-7.0.asc |  sudo gpg -o /usr/share/keyrings/mongodb-server-7.0.gpg --dearmor
echo "deb [ arch=amd64,arm64 signed-by=/usr/share/keyrings/mongodb-server-7.0.gpg ] https://repo.mongodb.org/apt/ubuntu jammy/mongodb-org/7.0 multiverse" | sudo tee /etc/apt/sources.list.d/mongodb-org-7.0.list
sudo apt update
sudo apt install mongodb-org -y
mongod --version
sudo systemctl start mongod
sudo ss -pnltu | grep 27017
sudo systemctl enable mongod

# Wait for MongoDB to start
sleep 10

# Mongodb User Name
mongodbUser_name=$(echo "$db_name" | tr '[:upper:]' '[:lower:]' | tr -d ' ')
echo "Your mongodb user name formatted: $mongodbUser_name"

# Create admin user
mongosh <<EOF
use $mongodbUser_name
db.createUser({user:"admin", pwd:"dbadmin123", roles: [{ role: "userAdminAnyDatabase", db: "admin" }, { role: "readWrite", db: "$mongodbUser_name" }]})
exit
EOF

# Enable authentication in MongoDB
# sudo sed -i '/#security:/a\security:\n  authorization: enabled' /etc/mongod.conf
# sudo sed -i "s/bindIp: 127.0.0.1/bindIp: 127.0.0.1,$public_ip/" /etc/mongod.conf
sudo systemctl restart mongod

# Install backend dependencies
echo "
################################################
#                INSTALL BACKEND               #
################################################
"
cd /home/admin/backend || exit
npm install
# npm install nodemailer
npm install @sendgrid/mail
npm install twilio
cat > .env << EOF
#Port
PORT = 5000

#Project Name
projectName = ${app_name}

#Secret key for jwt
JWT_SECRET = ${shared_jwt_secret}

#Gmail credentials for send email
# EMAIL = $EMAIL
# PASSWORD = $PASSWORD

#Sendgrid credentials for send email
SENDGRID_API_KEY = $SENDGRID_API_KEY
EMAIL=$EMAIL
# no need to use password for sendgrid
PASSWORD = $PASSWORD

# sms reminder credentials
TWILIO_ACCOUNT_SID = $TWILIO_ACCOUNT_SID
TWILIO_AUTH_TOKEN = $TWILIO_AUTH_TOKEN
TWILIO_PHONE_NUMBER = $TWILIO_PHONE_NUMBER

# GEMENI AI credentials
GEMINI_API_KEY=$GEMINI_API_KEY

# Optional: Ollama fallback
OLLAMA_HOST=$OLLAMA_HOST
OLLAMA_MODEL=$OLLAMA_MODEL

# Stripe webhooks (Dashboard → Developers → Webhooks, matching mode test/live)
STRIPE_CONNECT_WEBHOOK_SECRET="${STRIPE_CONNECT_WEBHOOK_SECRET}"
STRIPE_SUBSCRIPTION_WEBHOOK_SECRET="${STRIPE_SUBSCRIPTION_WEBHOOK_SECRET}"

# Partnero (Ambassadeurs) — VPS is always /home/admin from repo dev/admin
PARTNERO_PROGRAM_ID=${PARTNERO_PROGRAM_ID:-NOZ0WL16}
PARTNERO_API_KEY="${PARTNERO_API_KEY}"

#Server URL
baseURL=https://$app_domain/

#Secret key for API
secretKey = ${shared_secret_key}

#Mongodb string
MONGODB_CONNECTION_STRING = mongodb://admin:dbadmin123@${public_ip}:27017/${mongodbUser_name}
EOF
cd /home/admin/backend || exit
if grep -q '^PARTNERO_API_KEY=.\+' .env; then
  echo "[Partnero] API key present in /home/admin/backend/.env"
else
  echo "[Partnero] WARNING: PARTNERO_API_KEY empty — clicks only, no signups/commissions"
fi
if grep -q '^STRIPE_SUBSCRIPTION_WEBHOOK_SECRET=.\+' .env; then
  echo "[Stripe] subscription webhook secret present"
else
  echo "[Stripe] WARNING: STRIPE_SUBSCRIPTION_WEBHOOK_SECRET empty — /stripe/subscription/webhook returns 500"
fi
# Avoid "Script already launched" — restart if present, else start
if pm2 describe backend >/dev/null 2>&1; then
  pm2 restart backend --update-env --interpreter "$(which node)"
else
  pm2 start index.js --name backend --interpreter "$(which node)"
fi
pm2 status
node -v
pm2 save || true

# Install frontend dependencies and build
echo "
################################################
#                INSTALL FRONTEND              #
################################################
"
# Create config.js in the util directory
cd /home/admin/frontend/src/util || exit
cat > config.js << EOF
export const baseURL = "https://$app_domain/";
export const secretKey = "$shared_secret_key";
export const projectName = "$app_name";
EOF

# Go back to frontend root directory for npm commands
cd /home/admin/frontend || exit
echo $PATH
export PATH="$PATH:/root/.nvm/versions/node/v18.20.2/bin"
source ~/.bashrc
nvm use 18.20.2
npm install
echo $PATH
export PATH="$PATH:/root/.nvm/versions/node/v18.20.2/bin"
source ~/.bashrc
nvm use 18.20.2

# Build the frontend (OOM-safe on 4GB droplet)
echo "Building frontend..."
if ! run_cra_build "admin frontend" npm run build; then
    echo "ERROR: Frontend build command failed with exit code 1"
    echo "Please check the build output above for errors."
    free -h || true
    swapon --show || true
    exit 1
fi
BUILD_EXIT_CODE=0

# Verify build was successful
if [ ! -f "/home/admin/frontend/build/index.html" ]; then
    echo "ERROR: Frontend build failed - index.html not found!"
    echo "Build exit code was: $BUILD_EXIT_CODE"
    echo "Build directory contents:"
    ls -la /home/admin/frontend/build/ 2>/dev/null || echo "Build directory does not exist!"
    echo ""
    echo "Checking if build directory exists:"
    [ -d "/home/admin/frontend/build" ] && echo "Build directory exists" || echo "Build directory does NOT exist"
    echo ""
    echo "Please check the build output above for compilation errors."
    exit 1
fi

echo "Frontend build successful. Deploying to backend..."
# Remove old public directory and create new one
sudo rm -rf /home/admin/backend/public
sudo mkdir -p /home/admin/backend/public

# Copy all build files (using cp instead of mv for better error handling)
sudo cp -r /home/admin/frontend/build/* /home/admin/backend/public/

# Verify deployment
if [ ! -f "/home/admin/backend/public/index.html" ]; then
    echo "ERROR: Failed to deploy frontend build - index.html not found in backend/public!"
    exit 1
fi

echo "Frontend deployed successfully!"

# Install salon dependencies and build
echo "
################################################
#                INSTALL SALON              #
################################################
"
# Salon config.js is shipped in admin.zip (dev/admin/salon). Do not replace it with a static secretKey.
# API key + base URL are injected at runtime via /salonpanel/runtime-config.js (see build step below).
cd /home/admin/salon/src/util || exit
if grep -q 'export function getSecretKey' config.js 2>/dev/null; then
  echo "Salon config.js OK (from CI zip) — keeping source file"
elif [ -f "/home/admin/slotify2/dev/admin/salon/src/util/config.js" ]; then
  cp "/home/admin/slotify2/dev/admin/salon/src/util/config.js" config.js
  echo "Salon config.js copied from slotify2 checkout"
else
  echo "WARN: salon config.js outdated — applying getBaseURL/getSecretKey template"
  cat > config.js << 'EOFCFG'
/** API root — always absolute (never /salonpanel/salon/...). */
export function getBaseURL() {
  const runtime =
    typeof window !== "undefined" ? window.__SKEDISY_SALON__ : null;
  if (runtime?.apiBase) {
    let base = String(runtime.apiBase);
    if (base.includes("/salonpanel")) {
      const origin =
        typeof window !== "undefined" && window.location?.origin
          ? window.location.origin
          : "https://skedisy.com";
      base = `${origin}/`;
    }
    return base.endsWith("/") ? base : `${base}/`;
  }
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}/`;
  }
  return "/";
}

export function getSecretKey() {
  const runtime =
    typeof window !== "undefined" ? window.__SKEDISY_SALON__ : null;
  if (runtime?.apiKey) return String(runtime.apiKey);
  if (typeof process !== "undefined" && process.env?.REACT_APP_SECRET_KEY) {
    return process.env.REACT_APP_SECRET_KEY;
  }
  return "";
}

/** @deprecated Use getBaseURL() — evaluated once at import, may be stale */
export const baseURL = getBaseURL();
/** @deprecated Use getSecretKey() */
export const secretKey = getSecretKey();

export const projectName =
  typeof process !== "undefined" && process.env?.REACT_APP_NAME
    ? process.env.REACT_APP_NAME
    : "Skedisy";
EOFCFG
fi
if ! grep -q 'export function getSecretKey' config.js 2>/dev/null; then
  echo "ERROR: salon config.js still missing getSecretKey export — check dev/admin/salon in admin.zip"
  exit 1
fi

# Go back to salon root directory for npm commands
cd /home/admin/salon || exit
echo $PATH
export PATH="$PATH:/root/.nvm/versions/node/v18.20.2/bin"
source ~/.bashrc
nvm use 18.20.2
npm install
echo $PATH
export PATH="$PATH:/root/.nvm/versions/node/v18.20.2/bin"
source ~/.bashrc
nvm use 18.20.2

# Build the salon frontend (OOM-safe on 4GB droplet)
echo "Building salon frontend..."
if ! run_cra_build "salon frontend" env PUBLIC_URL=/salonpanel npm run build; then
    echo "ERROR: Salon build command failed"
    echo "Please check the build output above for errors."
    free -h || true
    exit 1
fi
BUILD_EXIT_CODE=0

# Verify build was successful
if [ ! -f "/home/admin/salon/build/index.html" ]; then
    echo "ERROR: Salon build failed - index.html not found!"
    echo "Build exit code was: $BUILD_EXIT_CODE"
    echo "Build directory contents:"
    ls -la /home/admin/salon/build/ 2>/dev/null || echo "Build directory does not exist!"
    echo ""
    echo "Checking if build directory exists:"
    [ -d "/home/admin/salon/build" ] && echo "Build directory exists" || echo "Build directory does NOT exist"
    echo ""
    echo "Please check the build output above for compilation errors."
    exit 1
fi

echo "Salon build successful. Deploying to backend..."
# Remove old salon directory and create new one
sudo rm -rf /home/admin/backend/salon
sudo mkdir -p /home/admin/backend/salon

# Copy all build files (using cp instead of mv for better error handling)
sudo cp -r /home/admin/salon/build/* /home/admin/backend/salon/

# Runtime config: API key + base URL (loaded before React bundle)
node -e "
const fs = require('fs');
const cfg = { apiBase: 'https://$app_domain/', apiKey: process.env.SECRET_KEY };
fs.writeFileSync(
  '/home/admin/backend/salon/runtime-config.js',
  'window.__SKEDISY_SALON__=' + JSON.stringify(cfg) + ';'
);
" SECRET_KEY="$shared_secret_key"

# Verify deployment
if [ ! -f "/home/admin/backend/salon/index.html" ]; then
    echo "ERROR: Failed to deploy salon build - index.html not found in backend/salon!"
    exit 1
fi

echo "Salon frontend deployed successfully!"


# Deploy salonportal static files
echo "
################################################
#                DEPLOY SALONPORTAL            #
################################################
"
sudo rm -rf /home/admin/backend/salonportal
mkdir -p /home/admin/backend/salonportal
# Prefer built public/ tree (new structure); fallback to flat salonportal root
if [ -f /home/admin/salonportal/public/index.html ]; then
  sudo cp -r /home/admin/salonportal/public/* /home/admin/backend/salonportal/
elif [ -f /home/admin/salonportal/index.html ]; then
  sudo cp -r /home/admin/salonportal/* /home/admin/backend/salonportal/
  sudo rm -rf /home/admin/backend/salonportal/src /home/admin/backend/salonportal/scripts /home/admin/backend/salonportal/public /home/admin/backend/salonportal/node_modules
else
  echo "ERROR: salonportal public build missing (run npm run build in salonportal)"
  exit 1
fi



# Configure Nginx
echo "
################################################
#                CONFIGURE NGINX               #
################################################
"

# Install Certbot for SSL
echo "Installing Certbot for SSL certificates..."
sudo apt install -y certbot python3-certbot-nginx

# Create Nginx configuration for domain (HTTP-only first)
sudo cat > /etc/nginx/sites-available/skedisy.com << 'EOF'
server {
    listen 80;
    listen [::]:80;
    server_name skedisy.com www.skedisy.com;
    client_max_body_size 300M;
    access_log /var/log/nginx/skedisy.access.log;
    error_log /var/log/nginx/skedisy.error.log;

    # Proxy settings
    location = /.well-known/assetlinks.json {
        proxy_pass http://localhost:5000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        default_type application/json;
    }

    location = /.well-known/apple-app-site-association {
        proxy_pass http://localhost:5000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        default_type application/json;
    }

    location / {
        proxy_pass http://localhost:5000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
        proxy_read_timeout 86400;
        proxy_redirect off;
        proxy_set_header X-Nginx-Proxy true;
    }

    # Runtime API key for salon panel (dynamic; not in webpack bundle)
    location = /salonpanel/runtime-config.js {
        proxy_pass http://localhost:5000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    # Serve Salon panel SPA at /salonpanel
    location ^~ /salonpanel/static/ {
        alias /home/admin/backend/salon/static/;
        access_log off;
        expires 1y;
        add_header Cache-Control "public, immutable";
    }

    location ^~ /salonpanel/ {
    alias /home/admin/backend/salon/;
    try_files $uri $uri/ /salonpanel/index.html;
    }

   

    # Static files
    location /static/ {
        alias /home/admin/backend/public/static/;
        expires 1y;
        add_header Cache-Control "public, immutable";
    }

    # Storage files
    location /storage/ {
        alias /home/admin/backend/storage/;
        expires 1y;
        add_header Cache-Control "public, immutable";
        add_header Access-Control-Allow-Origin *;
    }
}
EOF

# Enable the domain site and remove default
sudo ln -sf /etc/nginx/sites-available/skedisy.com /etc/nginx/sites-enabled/
# sudo rm -f /etc/nginx/sites-enabled/default

# Test Nginx configuration
sudo nginx -t

# Restart Nginx
sudo systemctl restart nginx

# Obtain SSL certificate
echo "Obtaining/Installing SSL certificate for skedisy.com (non-interactive)..."
sudo certbot --nginx -n \
    --email support@skedisy.com \
    --agree-tos \
    --no-eff-email \
    --redirect \
    --keep-until-expiring \
    --reinstall \
    -d skedisy.com \
    -d www.skedisy.com

# Reload Nginx after SSL certificate
sudo systemctl reload nginx
sudo systemctl restart nginx
clear

echo $PATH
export PATH="$PATH:/root/.nvm/versions/node/v18.20.2/bin"
source ~/.bashrc
nvm use 18.20.2
node -v
pm2 restart backend --interpreter $(which node)

echo "
################################################
#                CONGRATULATIONS!              #
################################################
Server setup is complete.
1. baseURL : https://$app_domain/
2. salonpanel : https://$app_domain/salonpanel
3. Secret key : $shared_secret_key
4. MONGODB_CONNECTION_STRING: "mongodb://admin:dbadmin123@$public_ip:27017/$mongodbUser_name"
5. Domain : $app_domain
"