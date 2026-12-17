"""Run once:  python seed.py            -> creates the first admin
              python seed.py --demo     -> also adds sample patients and a demo doctor
"""
import sys
import getpass
from werkzeug.security import generate_password_hash
from db import supabase
from auth import password_problem


def ask_password(label):
    while True:
        pw = getpass.getpass(f"{label} password: ")
        problem = password_problem(pw)
        if problem:
            print(problem)
            continue
        return pw


if __name__ == "__main__":
    uid = input("Admin User ID [admin]: ").strip() or "admin"
    supabase.table("users").insert({
        "full_name": "Administrator", "user_id": uid, "role": "admin",
        "password_hash": generate_password_hash(ask_password("Admin")),
    }).execute()
    print("Admin created.")

    if "--demo" in sys.argv:
        supabase.table("users").insert({
            "full_name": "Demo Doctor", "user_id": "doctor1", "role": "doctor",
            "password_hash": generate_password_hash(ask_password("Demo doctor")),
        }).execute()
        supabase.table("patients").insert([
            {"patient_code": "P0001", "first_name": "Ramesh", "surname": "Patil", "age": 58, "sex": "M", "village": "Karad", "mobile": "9800000001"},
            {"patient_code": "P0002", "first_name": "Sunita", "surname": "Jadhav", "age": 45, "sex": "F", "village": "Satara", "mobile": "9800000002"},
        ]).execute()
        print("Demo doctor and patients created.")
