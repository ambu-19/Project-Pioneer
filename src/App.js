import React, { useState } from "react";
import { BrowserRouter as Router, Routes, Route, Navigate } from "react-router-dom";
import Login from "./pages/Login";
import Home from "./pages/Home";
import CreateTimetable from "./pages/CreateTimetable";
import IndividualTimetable from "./pages/IndividualTimetable";

function PrivateRoute({ children }) {
  const auth = localStorage.getItem("nie_auth");
  return auth ? children : <Navigate to="/" replace />;
}

export default function App() {
  const [auth, setAuth] = useState(!!localStorage.getItem("nie_auth"));
  return (
    <Router>
      <Routes>
        <Route path="/" element={<Login setAuth={setAuth} />} />
        <Route path="/home" element={<PrivateRoute><Home /></PrivateRoute>} />
        <Route path="/create" element={<PrivateRoute><CreateTimetable /></PrivateRoute>} />
        <Route path="/individual" element={<PrivateRoute><IndividualTimetable /></PrivateRoute>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Router>
  );
}