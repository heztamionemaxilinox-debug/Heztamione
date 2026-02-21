const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');
const localtunnel = require('localtunnel');
const ngrok = require('ngrok');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

app.use(cors());
app.use(express.json());

// In-memory storage (in production, use a database)
let users = [];
let posts = [];
let onlineUsers = new Map(); // socket.id -> username

// REST API Routes

// Get all posts
app.get('/api/posts', (req, res) => {
  res.json(posts);
});

// Get all users
app.get('/api/users', (req, res) => {
  res.json(users.map(u => ({ username: u.username })));
});

// Register
app.post('/api/register', (req, res) => {
  console.log('Register request received:', req.body);
  const { username, password, email, displayName } = req.body;
  
  if (!username || !password) {
    console.log('Registration failed: Missing required fields');
    return res.status(400).json({ error: 'Username and password are required' });
  }
  
  // Validate password strength
  if (password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters' });
  }
  
  // Validate email format if provided
  if (email) {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({ error: 'Invalid email format' });
    }
    
    // Check for duplicate email (only if email is provided)
    if (users.find(u => u.email === email)) {
      console.log('Registration failed: Email already exists:', email);
      return res.status(400).json({ error: 'Email already registered' });
    }
  }
  
  if (users.find(u => u.username === username)) {
    console.log('Registration failed: User already exists:', username);
    return res.status(400).json({ error: 'Username already exists' });
  }
  
  const newUser = { 
    username, 
    password, 
    email: email || null,
    displayName: displayName || username,
    profilePic: null,
    bio: '',
    createdAt: new Date().toISOString()
  };
  
  users.push(newUser);
  console.log('Registration successful:', username);
  console.log('Total users:', users.length);
  res.json({ success: true, message: 'Registered successfully' });
});

// Login
app.post('/api/login', (req, res) => {
  console.log('Login request received:', req.body);
  const { username, password } = req.body;
  
  const user = users.find(u => u.username === username && u.password === password);
  
  if (user) {
    console.log('Login successful:', username);
    res.json({ 
      success: true, 
      username: user.username,
      email: user.email,
      displayName: user.displayName,
      profilePic: user.profilePic,
      bio: user.bio
    });
  } else {
    console.log('Login failed: Invalid credentials for:', username);
    res.status(401).json({ error: 'Invalid credentials' });
  }
});

// Update user profile
app.put('/api/users/profile', (req, res) => {
  const { username, displayName, bio, profilePic } = req.body;
  
  const user = users.find(u => u.username === username);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }
  
  if (displayName) user.displayName = displayName;
  if (bio !== undefined) user.bio = bio;
  if (profilePic !== undefined) user.profilePic = profilePic;
  
  console.log('Profile updated for:', username);
  res.json({ success: true, user });
});

// Create post
app.post('/api/posts', (req, res) => {
  const { user, content, image, video } = req.body;
  
  if (!user || !content) {
    return res.status(400).json({ error: 'User and content required' });
  }
  
  const post = {
    id: Date.now(),
    user,
    content,
    image: image || null,
    video: video || null,
    likedBy: [],
    comments: [],
    timestamp: new Date().toISOString()
  };
  
  posts.unshift(post);
  
  // Broadcast new post to all connected clients
  io.emit('newPost', post);
  
  res.json({ success: true, post });
});

// Like post
app.post('/api/posts/:id/like', (req, res) => {
  const { username } = req.body;
  const postId = parseInt(req.params.id);
  
  const post = posts.find(p => p.id === postId);
  if (!post) {
    return res.status(404).json({ error: 'Post not found' });
  }
  
  if (!post.likedBy.includes(username)) {
    post.likedBy.push(username);
    io.emit('postUpdated', post);
  } else {
    post.likedBy = post.likedBy.filter(u => u !== username);
    io.emit('postUpdated', post);
  }
  
  res.json({ success: true, likedBy: post.likedBy });
});

// Add comment
app.post('/api/posts/:id/comments', (req, res) => {
  const { user, text } = req.body;
  const postId = parseInt(req.params.id);
  
  const post = posts.find(p => p.id === postId);
  if (!post) {
    return res.status(404).json({ error: 'Post not found' });
  }
  
  const comment = { user, text, timestamp: new Date().toISOString() };
  post.comments.push(comment);
  
  io.emit('postUpdated', post);
  
  res.json({ success: true, comment });
});

// Get online users
app.get('/api/online', (req, res) => {
  res.json(Array.from(onlineUsers.values()));
});

// Socket.io handling
io.on('connection', (socket) => {
  console.log('User connected:', socket.id);
  
  socket.on('userJoined', (username) => {
    onlineUsers.set(socket.id, username);
    io.emit('onlineUsers', Array.from(onlineUsers.values()));
  });
  
  socket.on('disconnect', () => {
    const username = onlineUsers.get(socket.id);
    onlineUsers.delete(socket.id);
    io.emit('onlineUsers', Array.from(onlineUsers.values()));
    console.log('User disconnected:', username);
  });
  
  // Video call signaling
  socket.on('callUser', ({ userToCall, signalData, from }) => {
    io.to(userToCall).emit('callUser', { signalData, from });
  });
  
  socket.on('answerCall', ({ to, signalData }) => {
    io.to(to).emit('callAccepted', signalData);
  });
});

// Serve static files after API routes
app.use(express.static(path.join(__dirname)));

// Catch-all for SPA routing - serve index.html for unknown routes
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'heztamione_social.html'));
});

const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0'; // Bind to all network interfaces

server.listen(PORT, HOST, () => {
  console.log(`Heztamione Social Server running on port ${PORT}`);
});
