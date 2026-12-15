@echo off
setlocal
title SCRENNER Studio — Local Zero-Trust Capture Server
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-screnner.ps1"
