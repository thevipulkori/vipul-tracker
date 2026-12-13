
import { useState, useCallback } from "react";
import Dashboard from "./Dashboard";
import "./App.css";

function App() {
  const [isLogin, setIsLogin] = useState(true);

  const [isAuthenticated, setIsAuthenticated] = useState(
    !!localStorage.getItem("token")
  );

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  // LOGOUT FUNCTION
  const handleLogout = useCallback(() => {
    localStorage.removeItem("token");
    setIsAuthenticated(false);
    setMessage("");
    setPassword("");
  }, []);

  // LOGIN AND SIGNUP FUNCTION
  const handleSubmit = async (e) => {
    e.preventDefault();

    setMessage("");
    setLoading(true);

    try {
      const endpoint = isLogin ? "login" : "signup";

      const response = await fetch(
        `http://localhost:5000/api/auth/${endpoint}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            fullName: fullName.trim(),
            email: email.trim().toLowerCase(),
            password,
          }),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Something went wrong");
      }

      if (isLogin) {
        if (!data.token) {
          throw new Error("Login response did not contain a token.");
        }

        localStorage.setItem("token", data.token);
        setIsAuthenticated(true);
      } else {
        setMessage("Signup successful! You can now login.");

        setIsLogin(true);
        setFullName("");
        setEmail("");
        setPassword("");
      }

    } catch (error) {
      setMessage(error.message);
    } finally {
      setLoading(false);
    }
  };

  // SHOW DASHBOARD AFTER LOGIN
  if (isAuthenticated) {
    return <Dashboard onLogout={handleLogout} />;
  }

  // SHOW LOGIN / SIGNUP PAGE
  return (
    <div className="auth-container">
      <div className="auth-card">

        <h1>Welcome {isLogin ? "Back!" : "!"}</h1>

        <p className="subtitle">
          {isLogin
            ? "Login to your account"
            : "Create your new account"}
        </p>

        <form onSubmit={handleSubmit}>

          {!isLogin && (
            <input
              type="text"
              placeholder="Full Name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
            />
          )}

          <input
            type="email"
            placeholder="Email Address"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />

          <input
            type="password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={6}
          />

          <button type="submit" disabled={loading}>
            {loading
              ? "Please wait..."
              : isLogin
              ? "Login"
              : "Sign Up"}
          </button>

        </form>

        {message && (
          <p className="message">{message}</p>
        )}

        <p className="toggle-text">
          {isLogin
            ? "Don't have an account?"
            : "Already have an account?"}

          <span
            onClick={() => {
              setIsLogin(!isLogin);
              setMessage("");
            }}
          >
            {isLogin ? " Sign Up" : " Login"}
          </span>
        </p>

      </div>
    </div>
  );
}

export default App;
