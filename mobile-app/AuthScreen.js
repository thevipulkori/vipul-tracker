
import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
const API_URL = 'https://vipul-tracker-api.onrender.com/api/auth';
export default function AuthScreen({ onAuthenticated }) {
  const [isSignup, setIsSignup] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async () => {
    if (!email.trim() || !password.trim()) {
      setMessage('Please enter email and password.');
      return;
    }

    if (isSignup && !fullName.trim()) {
      setMessage('Please enter your full name.');
      return;
    }

    if (isSignup && password.length < 6) {
      setMessage('Password must contain at least 6 characters.');
      return;
    }

    try {
      setLoading(true);
      setMessage('');

      const endpoint = isSignup ? 'signup' : 'login';

      const response = await fetch(`${API_URL}/${endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...(isSignup ? { fullName: fullName.trim() } : {}),
          email: email.trim().toLowerCase(),
          password,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || 'Authentication failed.');
      }

      if (isSignup) {
        setIsSignup(false);
        setPassword('');
        setMessage('Account created! Please log in.');
        return;
      }

      if (!data.token) {
        throw new Error('Login token was not received.');
      }

      onAuthenticated(data.token, data.user);
    } catch (error) {
      setMessage(error.message || 'Unable to connect to server.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={styles.card}>
        <Text style={styles.title}>VIPUL TRACKER</Text>
        <Text style={styles.subtitle}>
          {isSignup ? 'Create your account' : 'Sign in to your account'}
        </Text>

        {isSignup && (
          <TextInput
            style={styles.input}
            placeholder="Full name"
            value={fullName}
            onChangeText={setFullName}
            autoCapitalize="words"
          />
        )}

        <TextInput
          style={styles.input}
          placeholder="Email address"
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
        />

        <TextInput
          style={styles.input}
          placeholder="Password"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoCapitalize="none"
        />

        {!!message && (
          <Text style={styles.message}>{message}</Text>
        )}

        <TouchableOpacity
          style={styles.button}
          onPress={handleSubmit}
          disabled={loading}
        >
          {loading ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.buttonText}>
              {isSignup ? 'CREATE ACCOUNT' : 'LOGIN'}
            </Text>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => {
            setIsSignup(!isSignup);
            setMessage('');
          }}
        >
          <Text style={styles.switchText}>
            {isSignup
              ? 'Already have an account? Login'
              : "Don't have an account? Sign up"}
          </Text>
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#e8f5e9',
    justifyContent: 'center',
    padding: 22,
  },
  card: {
    backgroundColor: '#fff',
    borderRadius: 18,
    padding: 22,
    elevation: 4,
  },
  title: {
    fontSize: 27,
    fontWeight: 'bold',
    color: '#1b5e20',
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 16,
    color: '#555',
    textAlign: 'center',
    marginTop: 10,
    marginBottom: 25,
  },
  input: {
    backgroundColor: '#f5f5f5',
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 10,
    padding: 14,
    fontSize: 16,
    marginBottom: 14,
  },
  button: {
    backgroundColor: '#1b5e20',
    padding: 16,
    borderRadius: 10,
    marginTop: 8,
    minHeight: 54,
    justifyContent: 'center',
  },
  buttonText: {
    color: '#fff',
    fontWeight: 'bold',
    fontSize: 17,
    textAlign: 'center',
  },
  message: {
    color: '#c62828',
    textAlign: 'center',
    marginBottom: 10,
  },
  switchText: {
    color: '#1b5e20',
    textAlign: 'center',
    marginTop: 20,
    fontWeight: '600',
  },
});
