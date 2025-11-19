#!/usr/bin/env node

/**
 * PRODUCTION-GRADE TEST API SERVER
 * Run this in a separate terminal to test the interceptor
 */

const http = require('http');
const PORT = 3000;

const server = http.createServer((req, res) => {
  // CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Terminal-ID, X-Interceptor-Version');
  res.setHeader('Content-Type', 'application/json');

  // Handle preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(200);
    res.end();
    return;
  }

  console.log(`\n[${new Date().toLocaleTimeString()}] ${req.method} ${req.url}`);
  console.log('Headers:', {
    'user-agent': req.headers['user-agent'],
    'authorization': req.headers['authorization'] ? '✓ Present' : '✗ Missing',
    'x-terminal-id': req.headers['x-terminal-id']
  });

  // GET /health - Health check (REQUIRED)
  if (req.method === 'GET' && req.url === '/health') {
    console.log('✓ Health check OK');
    res.writeHead(200);
    res.end(JSON.stringify({ status: 'ok', timestamp: new Date().toISOString() }));
    return;
  }

  // POST /receipt - Receive receipt data (REQUIRED)
  if (req.method === 'POST' && req.url === '/receipt') {
    let body = '';

    req.on('data', chunk => {
      body += chunk.toString();
    });

    req.on('end', () => {
      try {
        const receipt = JSON.parse(body);

        console.log('\n📄 RECEIPT RECEIVED:');
        console.log('─'.repeat(70));
        console.log(`  Receipt ID: ${receipt.receiptId}`);
        console.log(`  Terminal: ${receipt.terminalId}`);
        console.log(`  Timestamp: ${receipt.timestamp}`);
        console.log(`  Total: $${receipt.total}`);
        console.log(`  Items: ${receipt.itemCount}`);
        
        if (receipt.items && receipt.items.length > 0) {
          console.log('\n  Item Details:');
          receipt.items.forEach((item, i) => {
            console.log(`    ${i + 1}. ${item.name} x${item.quantity} = $${item.price}`);
          });
        }

        console.log('─'.repeat(70));
        console.log('✓ Receipt processed successfully\n');

        res.writeHead(200);
        res.end(JSON.stringify({
          status: 'ok',
          receiptId: receipt.receiptId,
          message: 'Receipt received and processed'
        }));

      } catch (error) {
        console.error('✗ Parse error:', error.message);
        res.writeHead(400);
        res.end(JSON.stringify({
          status: 'error',
          message: 'Invalid JSON in request body'
        }));
      }
    });

    return;
  }

  // POST /register - Auto-registration (OPTIONAL)
  if (req.method === 'POST' && req.url === '/register') {
    let body = '';

    req.on('data', chunk => {
      body += chunk.toString();
    });

    req.on('end', () => {
      try {
        const reg = JSON.parse(body);

        console.log('\n🔐 REGISTRATION REQUEST:');
        console.log('─'.repeat(70));
        console.log(`  Terminal ID: ${reg.terminalId}`);
        console.log(`  Hostname: ${reg.hostname}`);
        console.log(`  Platform: ${reg.platform}`);
        console.log(`  Version: ${reg.version}`);
        console.log('─'.repeat(70));

        const apiKey = 'test-key-' + Math.random().toString(36).substr(2, 9);
        const locationId = 'LOC-' + Math.random().toString(36).substr(2, 6).toUpperCase();

        console.log(`✓ Registered with API Key: ${apiKey}`);
        console.log(`✓ Location ID: ${locationId}\n`);

        res.writeHead(200);
        res.end(JSON.stringify({
          apiKey,
          locationId,
          terminalId: reg.terminalId
        }));

      } catch (error) {
        console.error('✗ Parse error:', error.message);
        res.writeHead(400);
        res.end(JSON.stringify({
          status: 'error',
          message: 'Invalid registration data'
        }));
      }
    });

    return;
  }

  // 404
  console.log('✗ Not Found');
  res.writeHead(404);
  res.end(JSON.stringify({
    status: 'error',
    message: 'Endpoint not found'
  }));
});

server.listen(PORT, '0.0.0.0', () => {
  console.clear();
  console.log('╔════════════════════════════════════════════════════════════╗');
  console.log('║                                                            ║');
  console.log('║         MOCK API SERVER - Receipt Interceptor Testing     ║');
  console.log('║                                                            ║');
  console.log('╚════════════════════════════════════════════════════════════╝\n');
  
  console.log('STATUS: ✓ Running\n');
  
  console.log('ENDPOINTS:');
  console.log('  • GET  /health          → Health check');
  console.log('  • POST /receipt         → Receive receipt data');
  console.log('  • POST /register        → Terminal registration\n');
  
  console.log('TO TEST WITH INTERCEPTOR:');
  console.log(`  API Endpoint: http://localhost:${PORT}`);
  console.log('  API Key: test-key-any\n');
  
  console.log('ADDRESS:');
  console.log(`  http://localhost:${PORT}`);
  console.log(`  http://127.0.0.1:${PORT}\n`);
  
  console.log('═'.repeat(64));
  console.log('Waiting for connections...\n');
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`\n✗ ERROR: Port ${PORT} is already in use!\n`);
    console.error('Solutions:');
    console.error(`  1. Kill existing process: netstat -ano | findstr :${PORT}`);
    console.error(`  2. Try different port: PORT=3001 node test-api.js`);
    console.error('  3. Wait a minute and try again\n');
  } else {
    console.error('\n✗ Server error:', error.message);
  }
  process.exit(1);
});

process.on('SIGINT', () => {
  console.log('\n\n' + '═'.repeat(64));
  console.log('Server stopped gracefully');
  console.log('═'.repeat(64) + '\n');
  process.exit(0);
});

// Log uncaught errors
process.on('uncaughtException', (err) => {
  console.error('\n✗ Uncaught exception:', err.message);
});