// setup-wizard.js (PRODUCTION-GRADE - FINAL & FIXED)
import { app, BrowserWindow, ipcMain, Tray, Menu, dialog, shell, nativeImage } from 'electron';
import path from 'path';
import fs from 'fs';
import { fork, exec, execSync } from 'child_process';
import os from 'os';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import https from 'https';
import http from 'http'; // Required for local mock API connection

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let mainWindow = null;
let tray = null;
let interceptorProcess = null;
let interceptorStats = {
  receiptsProcessed: 0,
  receiptsFailed: 0,
  lastReceipt: null,
  uptime: Date.now(),
  healthy: true,
  registered: false
};

const CONFIG_PATH = path.join(app.getPath('userData'), 'config.json');
const INTERCEPTOR_PATH = path.join(__dirname, 'interceptor-core.js');

// Ensure directories exist
try {
  const userDataDir = app.getPath('userData');
  if (!fs.existsSync(userDataDir)) {
    fs.mkdirSync(userDataDir, { recursive: true });
  }
} catch (error) {
  console.error('Failed to create user data directory:', error);
}

// Auto-launch on startup
try {
  app.setLoginItemSettings({
    openAtLogin: true,
    path: process.execPath
  });
} catch (error) {
  console.log('Could not set auto-launch:', error.message);
}

// ----------------------
// FUNCTIONS
function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    }
  } catch (error) {
    console.error('Failed to load config:', error);
  }
  return {
    apiEndpoint: '',
    apiKey: '',
    terminalId: generateTerminalId(),
    locationId: '',
    setupComplete: false
  };
}

function saveConfig(config) {
  try {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
    return true;
  } catch (error) {
    console.error('Failed to save config:', error);
    return false;
  }
}

function generateTerminalId() {
  const hostname = os.hostname();
  const mac = getMacAddress();
  const hash = crypto.createHash('md5').update(`${hostname}-${mac}`).digest('hex').substr(0, 8).toUpperCase();
  return `T-${hash}`;
}

function getMacAddress() {
  const interfaces = os.networkInterfaces();
  for (const name in interfaces) {
    for (const iface of interfaces[name]) {
      if (!iface.internal && iface.mac !== '00:00:00:00:00:00') {
        return iface.mac;
      }
    }
  }
  return 'unknown';
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 900,
    height: 700,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false
    },
    title: 'Receipt Interceptor Setup',
    resizable: true,
    center: true,
    show: false
  });

  mainWindow.loadFile(path.join(__dirname, 'setup.html'))
    .then(() => {
      console.log('Window loaded successfully');
      mainWindow.show();
    })
    .catch(err => {
      console.error('Failed to load setup.html:', err);
      dialog.showErrorBox('Load Error', `Failed to load interface: ${err.message}`);
    });

  mainWindow.on('close', (event) => {
    if (!app.isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
    return false;
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  if (process.env.NODE_ENV === 'development') {
    mainWindow.webContents.openDevTools({ mode: 'right' });
  }
}

function createTray() {
  try {
    let trayIcon = null;
    const iconPath = path.join(__dirname, 'assets', 'tray-icon.png');
    
    if (fs.existsSync(iconPath)) {
      trayIcon = nativeImage.createFromPath(iconPath);
    } else {
      trayIcon = nativeImage.createEmpty();
    }

    tray = new Tray(trayIcon);
    tray.setToolTip('Receipt Interceptor');
    
    updateTrayMenu();

    tray.on('click', () => {
      if (mainWindow) {
        if (mainWindow.isVisible()) {
          mainWindow.hide();
        } else {
          mainWindow.show();
          mainWindow.focus();
        }
      } else {
        createWindow();
      }
    });

    console.log('Tray created successfully');
  } catch (error) {
    console.error('Failed to create tray:', error);
  }
}

function updateTrayMenu() {
  if (!tray) return;
  
  const config = loadConfig();
  const running = interceptorProcess !== null;

  const contextMenu = Menu.buildFromTemplate([
    { label: `Receipt Interceptor v3.0`, enabled: false },
    { type: 'separator' },
    { label: `Terminal: ${config.terminalId}`, enabled: false },
    { label: `Status: ${running ? (interceptorStats.healthy ? 'Running' : 'Unhealthy') : 'Stopped'}`, enabled: false },
    { label: `Receipts: ${interceptorStats.receiptsProcessed}`, enabled: false },
    { type: 'separator' },
    {
      label: running ? 'Stop Interceptor' : 'Start Interceptor',
      click: () => { 
        if (running) {
          stopInterceptor();
        } else {
          startInterceptor();
        }
      }
    },
    {
      label: 'Open Dashboard',
      click: () => { 
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        } else {
          createWindow();
        }
      }
    },
    { type: 'separator' },
    {
      label: 'View Logs',
      click: () => { 
        const logsPath = path.join(app.getPath('userData'), 'logs');
        if (!fs.existsSync(logsPath)) {
          fs.mkdirSync(logsPath, { recursive: true });
        }
        shell.openPath(logsPath);
      }
    },
    { type: 'separator' },
    { 
      label: 'Quit', 
      click: () => { 
        app.isQuitting = true;
        app.quit();
      }
    }
  ]);

  tray.setContextMenu(contextMenu);
  tray.setToolTip(`Receipt Interceptor - ${running ? 'Running' : 'Stopped'}`);
}

function startInterceptor() {
  if (interceptorProcess) {
    console.log('Interceptor already running');
    return;
  }

  const config = loadConfig();
  if (!config.apiEndpoint) {
    dialog.showMessageBox({ 
      type: 'warning', 
      title: 'Configuration Required', 
      message: 'Please complete the setup wizard first.', 
      buttons: ['OK'] 
    });
    if (mainWindow) {
      mainWindow.show();
    } else {
      createWindow();
    }
    return;
  }

  console.log('Starting interceptor process...');

  try {
    interceptorProcess = fork(INTERCEPTOR_PATH, [], {
      env: { 
        ...process.env, 
        API_ENDPOINT: config.apiEndpoint, 
        API_KEY: config.apiKey, 
        TERMINAL_ID: config.terminalId, 
        LOCATION_ID: config.locationId 
      },
      silent: false
    });

    interceptorProcess.on('message', (msg) => {
      if (msg.type === 'status') {
        interceptorStats = { ...interceptorStats, ...msg.stats, ...msg.config };
        updateTrayMenu();
        if (mainWindow && mainWindow.webContents) {
          mainWindow.webContents.send('status-update', interceptorStats);
        }
      } else if (msg.type === 'log') {
        if (mainWindow && mainWindow.webContents) {
          mainWindow.webContents.send('log-message', msg);
        }
      }
    });

    interceptorProcess.on('error', (error) => {
      console.error('Interceptor process error:', error);
    });

    interceptorProcess.on('exit', (code, signal) => {
      console.log(`Interceptor exited with code ${code}, signal ${signal}`);
      interceptorProcess = null;
      updateTrayMenu();

      if (code !== 0 && code !== null && !app.isQuitting) {
        dialog.showMessageBox({ 
          type: 'error', 
          title: 'Interceptor Stopped', 
          message: `The interceptor stopped unexpectedly (exit code: ${code})`, 
          buttons: ['Restart', 'Cancel'] 
        }).then(result => { 
          if (result.response === 0) {
            setTimeout(startInterceptor, 2000);
          }
        });
      }
    });

    updateTrayMenu();
    console.log('Interceptor started successfully');
  } catch (error) {
    console.error('Failed to start interceptor:', error);
    dialog.showErrorBox('Start Error', `Failed to start interceptor: ${error.message}`);
  }
}

function stopInterceptor() {
  if (interceptorProcess) {
    try {
      interceptorProcess.kill('SIGTERM');
      interceptorProcess = null;
      updateTrayMenu();
      console.log('Interceptor stopped');
    } catch (error) {
      console.error('Failed to stop interceptor:', error);
    }
  }
}

// ----------------------
// IPC HANDLERS
ipcMain.handle('get-config', async () => {
  return loadConfig();
});

ipcMain.handle('save-config', async (event, config) => {
  return saveConfig(config);
});

// FIXED: Improved connection test to handle http/https correctly
ipcMain.handle('test-connection', async (event, endpoint, apiKey) => {
  console.log(`Testing connection to: ${endpoint}`);
  
  return new Promise((resolve) => {
    let url;
    try { 
      // Append /health for the check
      url = new URL(endpoint + '/health'); 
    } catch (err) {
      console.error('Invalid URL:', err.message);
      return resolve({ success: false, error: 'Invalid URL format' }); 
    }

    const options = { 
      method: 'GET', 
      headers: { 
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      }, 
      timeout: 10000 
    };

    console.log(`Connecting to ${url.hostname}:${url.port || (url.protocol === 'https:' ? 443 : 80)}`);

    // Use http module for http: protocol, https module for https: protocol
    const lib = url.protocol === 'https:' ? https : http;
    
    const req = lib.request(url, options, res => {
      console.log(`Response status: ${res.statusCode}`);
      resolve({ 
        success: res.statusCode >= 200 && res.statusCode < 300, 
        statusCode: res.statusCode,
        message: res.statusCode >= 200 && res.statusCode < 300 ? 'Connected successfully' : `Server returned ${res.statusCode}`
      });
    });

    req.on('error', err => {
      console.error('Connection error:', err.message);
      resolve({ 
        success: false, 
        error: err.message,
        code: err.code
      });
    });

    req.on('timeout', () => { 
      req.destroy(); 
      console.error('Request timeout');
      resolve({ success: false, error: 'Connection timeout (10s). Check if API is running.' }); 
    });

    req.end();
  });
});

ipcMain.handle('start-interceptor', async () => {
  startInterceptor();
  return true;
});

ipcMain.handle('stop-interceptor', async () => {
  stopInterceptor();
  return true;
});

ipcMain.handle('get-status', async () => {
  return { 
    running: interceptorProcess !== null, 
    stats: interceptorStats 
  };
});

ipcMain.handle('open-logs', async () => {
  const logsPath = path.join(app.getPath('userData'), 'logs');
  if (!fs.existsSync(logsPath)) {
    fs.mkdirSync(logsPath, { recursive: true });
  }
  shell.openPath(logsPath);
  return true;
});

// Helper function for Print Spooler check fallback
const resolveSpoolerCheck = (resolve, initialStdout, initialError) => {
  console.log('Fallback: checking with tasklist...');
  
  // Final fallback to check if the process is running
  exec('tasklist | findstr /I "spoolsv"', { timeout: 5000 }, (err2, stdout2) => {
    const running = !!stdout2 && stdout2.length > 0;
    console.log('tasklist result:', running ? 'Running' : 'Not found', err2 ? err2.message : '');
    
    // Resolve the promise, ensuring it doesn't hang
    resolve({
      running,
      installed: running || !!initialStdout || !initialError, 
      message: running ? 'Print Spooler is running' : 'Print Spooler may not be running or an error occurred'
    });
  });
};

// NEW FIXED: Robust spooler check that always resolves the promise
ipcMain.handle('check-spooler', async () => {
  return new Promise((resolve) => {
    console.log('Checking Print Spooler status...');
    
    try {
      // Try using sc command first
      exec('sc query spooler', { timeout: 5000 }, (err, stdout, stderr) => {
        console.log('sc query result:', stdout ? 'Success' : 'Failed', err ? err.message : '');

        if (err) {
          // Execution failed or timed out (e.g., Command Not Found, timeout, permissions)
          console.log('sc query failed or timed out. Falling back to tasklist.');
          return resolveSpoolerCheck(resolve, stdout, err);
        }

        if (stdout && stdout.includes('RUNNING')) {
          console.log('Print Spooler is running');
          return resolve({
            running: true,
            installed: true,
            message: 'Print Spooler is running'
          });
        }

        if (stdout && stdout.includes('STOPPED')) {
          console.log('Print Spooler is installed but stopped');
          return resolve({
            running: false,
            installed: true,
            message: 'Print Spooler is installed but stopped'
          });
        }

        // If we reach here, sc query ran but returned an unexpected or non-committal status. Use fallback.
        return resolveSpoolerCheck(resolve, stdout, null);
      });
    } catch (error) {
      console.error('Spooler check error (Initial failure):', error.message);
      // Catch synchronous errors from exec call itself
      resolve({
        running: false,
        installed: false,
        error: error.message,
        message: 'Could not execute system checks.'
      });
    }
  });
});

// NEW FIXED: Start spooler with better error handling
ipcMain.handle('start-spooler', async () => {
  return new Promise((resolve) => {
    console.log('Attempting to start Print Spooler...');
    
    try {
      exec('net start spooler', { timeout: 5000 }, (err, stdout, stderr) => {
        if (err) {
          // Check if it's already running (common error output)
          if (stderr && stderr.includes('already')) {
            console.log('Print Spooler is already running');
            return resolve({ 
              success: true,
              message: 'Print Spooler was already running'
            });
          }
          
          console.error('Failed to start spooler:', err.message);
          return resolve({ 
            success: false,
            error: err.message
          });
        }

        console.log('Print Spooler started successfully');
        resolve({ 
          success: true,
          message: 'Print Spooler started successfully'
        });
      });
    } catch (error) {
      console.error('Start spooler error:', error.message);
      resolve({ 
        success: false,
        error: error.message
      });
    }
  });
});

// ----------------------
// APP LIFECYCLE
app.on('ready', () => {
  console.log('App ready, initializing...');
  console.log('User data path:', app.getPath('userData'));
  
  createTray();
  
  const config = loadConfig();
  console.log('Config loaded:', { setupComplete: config.setupComplete, terminalId: config.terminalId });
  
  if (!config.setupComplete) {
    createWindow();
  } else {
    startInterceptor();
  }
});

app.on('window-all-closed', () => {
  console.log('All windows closed, keeping app running');
});

app.on('before-quit', () => {
  console.log('App quitting...');
  app.isQuitting = true;
  stopInterceptor();
});

app.on('activate', () => {
  if (!mainWindow) {
    createWindow();
  }
});

process.on('uncaughtException', (error) => {
  console.error('Uncaught exception:', error);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled rejection at:', promise, 'reason:', reason);
});

console.log('Setup wizard initialized');